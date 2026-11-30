import pg from "pg"; // CommonJS: importacao padrao funciona no Node (node --test) e no Next.
import { isMenuText, menuTextLimits } from "./menu-text.ts";
import { isHttpsDestination } from "./plate-configuration.ts";
import { isGoogleReviewUrl } from "./google-review.ts";
import { isMenuAccentFor, type MenuAccent } from "./place-color.ts";

// Resolver publico NFC/QR (P4/H2). Uso EXCLUSIVO do servidor: conecta ao PostgreSQL como
// nfc_resolver_executor, papel que so executa nfc_private.resolve_plate(text). Nenhuma credencial
// chega ao navegador; nenhum destino e consultado (sem fetch, HEAD ou DNS). Sem logs: codigo publico
// e URL de destino nunca sao registrados.

// Menu publico (08C, C1): somente o que a pagina exibe. Sem identificadores, revisoes, posicoes, ocultos ou autoria.
export const publicMenuButtonTypes = ["GOOGLE_REVIEW", "WEBSITE", "SCHEDULING", "FOOD_MENU"] as const;
// 08F.1: o Google chega SEM titulo (rotulo padronizado na pagina) e somente com link oficial aprovado.
export type PublicMenuButton = { type: (typeof publicMenuButtonTypes)[number]; title: string | null; url: string };
// M3.0: identidade EFETIVA da publicacao vigente. Versao = prefixo do sha256 do conteudo (nunca IDs ou caminhos);
// null = publicacao anterior a identidade (a pagina mostra a inicial). Capa nula = ausente ou oculta.
export type PublicIdentityImage = { version: string; framing: { focusX: number; focusY: number; zoom: number } };
export type PublicIdentity = { profile: PublicIdentityImage; cover: PublicIdentityImage | null };
export type PublicMenu = { name: string; description: string | null; theme: "LIGHT" | "DARK"; buttons: PublicMenuButton[]; identity: PublicIdentity | null;
  // Etapa 4: cor congelada na publicacao vigente (null = Cobalt ADSCOM).
  accent?: MenuAccent | null };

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
// Pool UNICO do executor (mesmos limites H6), compartilhado pela pagina e pela entrega de imagens (M3.1).
export function resolverPool(): pg.Pool | null {
  const connectionString = process.env.NFC_RESOLVER_DATABASE_URL;
  if (!connectionString) return null;
  if (!pool) {
    pool = new pg.Pool({ connectionString, ...resolverPoolOptions, application_name: "adscom-nfc-resolver" });
    pool.on("error", () => { /* conexao ociosa perdida: a proxima consulta reconecta; sem log */ });
  }
  return pool;
}

function defaultQuery(): ResolverQuery | null {
  const current = resolverPool();
  if (!current) return null;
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

const versionPattern = /^[0-9a-f]{16}$/;
const unit = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
function readIdentityImage(value: unknown): PublicIdentityImage | null {
  if (!value || typeof value !== "object" || Array.isArray(value) || !exactKeys(value, ["version", "framing"])) return null;
  const v = value as Record<string, unknown>;
  const f = v.framing as Record<string, unknown> | null;
  if (typeof v.version !== "string" || !versionPattern.test(v.version) || !f || typeof f !== "object" || Array.isArray(f)
    || !exactKeys(f, ["focusX", "focusY", "zoom"]) || !unit(f.focusX) || !unit(f.focusY)
    || typeof f.zoom !== "number" || !Number.isFinite(f.zoom) || f.zoom < 1) return null;
  return { version: v.version, framing: { focusX: f.focusX, focusY: f.focusY, zoom: f.zoom } };
}
function readIdentity(value: unknown): PublicIdentity | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== "object" || Array.isArray(value) || !exactKeys(value, ["profile", "cover"])) return undefined;
  const v = value as Record<string, unknown>;
  const profile = readIdentityImage(v.profile);
  const cover = v.cover === null ? null : readIdentityImage(v.cover);
  if (!profile || (v.cover !== null && !cover)) return undefined;
  return { profile, cover };
}

// C8: o mesmo contrato do banco, verificado de novo aqui. Qualquer desvio => null (a resposta vira 503 neutro).
export function readPublicMenu(value: unknown): PublicMenu | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  // Etapa 4: "accent" passou a fazer parte do contrato do resolvedor (null quando nao ha cor confirmada).
  if (!exactKeys(value, ["name", "description", "theme", "accent", "buttons", "identity"])
    && !exactKeys(value, ["name", "description", "theme", "buttons", "identity"])) return null;
  const m = value as Record<string, unknown>;
  if (!isMenuText(m.name, menuTextLimits.displayName)) return null;
  if (!(m.description === null || isMenuText(m.description, menuTextLimits.description))) return null;
  if (m.theme !== "LIGHT" && m.theme !== "DARK") return null;
  if (!Array.isArray(m.buttons) || m.buttons.length < 1 || m.buttons.length > 10) return null;
  const buttons: PublicMenuButton[] = [];
  for (const raw of m.buttons) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || !exactKeys(raw, ["type", "title", "url"])) return null;
    const b = raw as Record<string, unknown>;
    if (!(publicMenuButtonTypes as readonly unknown[]).includes(b.type)) return null;
    if (b.type === "GOOGLE_REVIEW" ? b.title !== null || !isGoogleReviewUrl(b.url)
      : !isMenuText(b.title, menuTextLimits.buttonTitle) || !isHttpsDestination(b.url)) return null;
    buttons.push({ type: b.type as PublicMenuButton["type"], title: b.title as string | null, url: b.url as string });
  }
  const identity = readIdentity(m.identity);
  if (identity === undefined) return null;
  if (!(m.accent === undefined || m.accent === null || isMenuAccentFor(m.accent, m.theme))) return null;
  return { name: m.name as string, description: m.description as string | null, theme: m.theme, buttons, identity,
    ...(m.accent !== undefined ? { accent: m.accent as MenuAccent | null } : {}) };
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
