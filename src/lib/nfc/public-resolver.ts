import pg from "pg"; // CommonJS: importacao padrao funciona no Node (node --test) e no Next.
import { isHttpsDestination } from "./plate-configuration.ts";

// Resolver publico NFC/QR (P4/H2). Uso EXCLUSIVO do servidor: conecta ao PostgreSQL como
// nfc_resolver_executor, papel que so executa nfc_private.resolve_plate(text). Nenhuma credencial
// chega ao navegador; nenhum destino e consultado (sem fetch, HEAD ou DNS). Sem logs: codigo publico
// e URL de destino nunca sao registrados.

// Decisao interna (H9): "kind" extensivel; o menu digital acrescentara um novo tipo no futuro.
export type ResolverDecision =
  | { kind: "REDIRECT"; url: string }
  | { kind: "UNAVAILABLE" }
  | { kind: "ERROR" }; // infraestrutura indisponivel ou resposta inesperada (fail closed => 503)

// Codigo permanente (P7): 16 bytes em Base64URL canonico sem padding (22 caracteres).
const publicCodePattern = /^[A-Za-z0-9_-]{21}[AQgw]$/;
export function isPublicCode(value: unknown): value is string {
  return typeof value === "string" && publicCodePattern.test(value);
}

export const resolverExecutorRole = "nfc_resolver_executor";
// H6: limites do pool (o papel no banco tambem tem CONNECTION LIMIT 5 e statement_timeout 1s).
export const resolverPoolOptions = { max: 5, connectionTimeoutMillis: 2000, query_timeout: 1500, idleTimeoutMillis: 10000 } as const;

export type ResolverQuery = (code: string) => Promise<{ executor: unknown; decision: unknown }>;

let pool: pg.Pool | null = null;

// Conexao criada sob demanda, somente a partir de NFC_RESOLVER_DATABASE_URL (servidor). Ausente => null.
// Em producao a string deve exigir TLS com verificacao (ex.: sslmode=verify-full e sslrootcert).
function defaultQuery(): ResolverQuery | null {
  const connectionString = process.env.NFC_RESOLVER_DATABASE_URL;
  if (!connectionString) return null;
  if (!pool) {
    pool = new pg.Pool({ connectionString, ...resolverPoolOptions, application_name: "adscom-nfc-resolver" });
    pool.on("error", () => { /* conexao ociosa perdida: a proxima consulta reconecta; sem log */ });
  }
  const current = pool;
  return async (code) => {
    // Uma unica consulta (compativel com pooler em modo transacao). current_user prova que a credencial
    // configurada e a do executor: credencial privilegiada e recusada (fail closed).
    const result = await current.query({ text: "select current_user as executor, nfc_private.resolve_plate($1) as decision", values: [code] });
    return result.rows[0] ?? { executor: null, decision: null };
  };
}

// Valida a resposta do banco; qualquer forma inesperada e tratada como falha (503), nunca como destino.
export function classifyResolution(row: { executor: unknown; decision: unknown }): ResolverDecision {
  if (row.executor !== resolverExecutorRole) return { kind: "ERROR" };
  const decision = row.decision as Record<string, unknown> | null;
  if (!decision || typeof decision !== "object") return { kind: "ERROR" };
  if (decision.kind === "UNAVAILABLE" && Object.keys(decision).length === 1) return { kind: "UNAVAILABLE" };
  if (decision.kind === "REDIRECT" && Object.keys(decision).length === 2 && isHttpsDestination(decision.url)) {
    return { kind: "REDIRECT", url: decision.url };
  }
  return { kind: "ERROR" };
}

export async function resolvePublicCode(code: unknown, query: ResolverQuery | null = defaultQuery()): Promise<ResolverDecision> {
  // Malformado: resposta neutra sem tocar no banco.
  if (!isPublicCode(code)) return { kind: "UNAVAILABLE" };
  if (!query) return { kind: "ERROR" }; // sem configuracao do executor
  try {
    return classifyResolution(await query(code));
  } catch {
    return { kind: "ERROR" }; // conexao recusada, pool esgotado, timeout: sem detalhes
  }
}
