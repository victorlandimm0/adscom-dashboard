import pg from "pg"; // CommonJS: importacao padrao funciona no Node (node --test) e no Next.
import { isMenuText, menuTextLimits } from "./menu-text.ts";
import { isHttpsDestination } from "./plate-configuration.ts";

// Resolver publico NFC/QR (P4/H2). Uso EXCLUSIVO do servidor: conecta ao PostgreSQL como
// nfc_resolver_executor, papel que so executa nfc_private.resolve_plate(text). Nenhuma credencial
// chega ao navegador; nenhum destino e consultado (sem fetch, HEAD ou DNS). Sem logs: codigo publico
// e URL de destino nunca sao registrados.

// Menu publico (08C, C1): somente o que a pagina exibe. Sem identificadores, revisoes, posicoes, ocultos ou autoria.
export const publicMenuButtonTypes = ["WEBSITE", "SCHEDULING", "FOOD_MENU"] as const;
export type PublicMenuButton = { type: (typeof publicMenuButtonTypes)[number]; title: string; url: string };
export type PublicMenu = { name: string; description: string | null; theme: "LIGHT" | "DARK"; buttons: PublicMenuButton[] };

// Decisao interna (H9): "kind" extensivel.
export type ResolverDecision =
  | { kind: "REDIRECT"; url: string }
  | { kind: "MENU"; menu: PublicMenu }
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

const exactKeys = (value: object, keys: string[]) => {
  const own = Object.keys(value).sort();
  return own.length === keys.length && [...keys].sort().every((key, index) => key === own[index]);
};

// C8: o mesmo contrato do banco, verificado de novo aqui. Qualquer desvio => null (a resposta vira 503 neutro).
export function readPublicMenu(value: unknown): PublicMenu | null {
  if (!value || typeof value !== "object" || Array.isArray(value) || !exactKeys(value, ["name", "description", "theme", "buttons"])) return null;
  const m = value as Record<string, unknown>;
  if (!isMenuText(m.name, menuTextLimits.displayName)) return null;
  if (!(m.description === null || isMenuText(m.description, menuTextLimits.description))) return null;
  if (m.theme !== "LIGHT" && m.theme !== "DARK") return null;
  if (!Array.isArray(m.buttons) || m.buttons.length < 1 || m.buttons.length > 10) return null;
  const buttons: PublicMenuButton[] = [];
  for (const raw of m.buttons) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || !exactKeys(raw, ["type", "title", "url"])) return null;
    const b = raw as Record<string, unknown>;
    if (!(publicMenuButtonTypes as readonly unknown[]).includes(b.type) || !isMenuText(b.title, menuTextLimits.buttonTitle)
      || !isHttpsDestination(b.url)) return null;
    buttons.push({ type: b.type as PublicMenuButton["type"], title: b.title as string, url: b.url as string });
  }
  return { name: m.name as string, description: m.description as string | null, theme: m.theme, buttons };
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
  if (decision.kind === "MENU" && Object.keys(decision).length === 2) {
    const menu = readPublicMenu(decision.menu);
    if (menu) return { kind: "MENU", menu };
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
