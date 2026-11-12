import { randomUUID } from "node:crypto";

// Configuracao publicada da placa (decisao 6), modo DIRETO. Uso exclusivo do servidor:
// recebe o cliente Supabase da sessao (SSR), que envia o JWT do proprio usuario.
// A identidade NUNCA e enviada: o banco a deriva do JWT verificado. A organizacao tambem
// nao: vem da placa travada no banco. Uma chamada = uma transacao (RPC unica).
export const configurePlateDirectRpc = "nfc_configure_plate_direct";

export type ConfigurePlateDirectRequest = {
  plateId: string;
  baseRevision: number;
  idempotencyKey: string;
  destinationUrl: string;
};

export type ConfigurationAbortReason =
  | "INVALID_REQUEST" | "FORBIDDEN" | "REVISION_CONFLICT" | "IDEMPOTENCY_CONFLICT"
  | "INCONSISTENT" | "ISOLATION_UNAVAILABLE" | "TRANSACTION_ABORTED" | "DESTINATION_BLOCKED";

// CONFIRMED: banco confirmou. ABORTED: banco/PostgREST respondeu erro (transacao desfeita).
// UNKNOWN: timeout, rede ou resposta inverificavel. Nunca e falha definitiva: reenviar o
// MESMO pedido (mesma chave) reconcilia por replay. Nao ha retry automatico aqui.
export type ConfigurationResult =
  | { status: "CONFIRMED"; outcome: "COMMITTED" | "IDEMPOTENT_REPLAY"; configurationId: string; revision: number; destinationUrl: string }
  | { status: "ABORTED"; reason: ConfigurationAbortReason }
  | { status: "UNKNOWN"; reason: "COMMIT_UNKNOWN" };

type RpcError = { code?: string | null; message?: string } | null;
export type RpcClient = {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: RpcError }>;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const idempotencyKeyPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const reservedLabels = new Set(["localhost", "local", "internal", "lan", "home", "corp", "invalid", "onion"]);
// H8: dominios de topo reservados/nao publicos, recusados somente como ULTIMO rotulo (mesmo contrato do banco).
const reservedTopLevel = new Set(["test", "example", "alt", "arpa"]);

// Mesmo contrato conservador de nfc_private.is_https_destination (o banco e a autoridade).
export function isHttpsDestination(value: unknown): value is string {
  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > 2048) return false;
  const match = /^https:\/\/([a-z0-9.-]+)\//.exec(value);
  if (!match) return false;
  if (/[^\x21-\x7E]/.test(value) || /[\\#]/.test(value)) return false;
  if (/%(?![0-9A-F]{2})/.test(value) || /%(0[0-9a-f]|1[0-9a-f]|7f|25|2f|5c)/i.test(value)) return false;
  if (/\/\.\.?(\/|\?|$)/.test(value)) return false;
  // F3: nao reservado codificado (ALPHA, DIGIT, - . _ ~) e equivalente ao literal; recusado (mesmo contrato do banco).
  if (/%(3[0-9]|4[1-9A-F]|5[0-9A]|6[1-9A-F]|7[0-9A]|2D|2E|5F|7E)/.test(value)) return false;
  const host = match[1];
  if (host.length > 253) return false;
  const labels = host.split(".");
  if (labels.length < 2 || !/^[a-z]{2,63}$/.test(labels[labels.length - 1])) return false;
  if (reservedTopLevel.has(labels[labels.length - 1])) return false;
  return labels.every(label => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(label)
    && !label.startsWith("xn--") && !reservedLabels.has(label));
}

export function isConfigurePlateDirectRequest(value: unknown): value is ConfigurePlateDirectRequest {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  return typeof r.plateId === "string" && uuidPattern.test(r.plateId)
    && Number.isSafeInteger(r.baseRevision) && (r.baseRevision as number) >= 0 && (r.baseRevision as number) < Number.MAX_SAFE_INTEGER
    && typeof r.idempotencyKey === "string" && idempotencyKeyPattern.test(r.idempotencyKey)
    && isHttpsDestination(r.destinationUrl);
}

// Chave por intencao de publicacao: gerar uma vez e reutilizar em reenvios do mesmo pedido.
export function newIdempotencyKey(): string {
  return `cfg-${randomUUID()}`;
}

const sqlStateReasons: Record<string, ConfigurationAbortReason> = {
  "42501": "FORBIDDEN",
  PT409: "REVISION_CONFLICT", // base desatualizada; HTTP 409, nunca retentado pelo PostgREST
  "40001": "REVISION_CONFLICT", // so chega aqui se o PostgREST esgotar suas retentativas
  "23505": "IDEMPOTENCY_CONFLICT",
  "22023": "INVALID_REQUEST",
  PT423: "DESTINATION_BLOCKED", // destino com bloqueio de seguranca vigente (incremento 6)
  "23514": "INCONSISTENT",
  "23503": "INCONSISTENT",
  "55000": "ISOLATION_UNAVAILABLE",
};
// Erros do PostgREST antes de abrir transacao (JWT invalido/expirado/claims).
const postgrestReasons: Record<string, ConfigurationAbortReason> = { PGRST301: "FORBIDDEN", PGRST302: "FORBIDDEN", PGRST303: "FORBIDDEN" };

export function classifyConfigurationError(error: RpcError): ConfigurationResult {
  const code = typeof error?.code === "string" ? error.code : "";
  if (Object.hasOwn(postgrestReasons, code)) return { status: "ABORTED", reason: postgrestReasons[code] };
  if (/^[0-9A-Z]{5}$/.test(code)) return { status: "ABORTED", reason: sqlStateReasons[code] ?? "TRANSACTION_ABORTED" };
  return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" }; // rede, gateway, corpo sem codigo
}

export function classifyConfigurationData(data: unknown, request: ConfigurePlateDirectRequest): ConfigurationResult {
  const unknown = { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" } as const;
  if (!data || typeof data !== "object") return unknown;
  const d = data as { outcome?: unknown; configurationId?: unknown; plate?: Record<string, unknown>; current?: Record<string, unknown> };
  if ((d.outcome !== "COMMITTED" && d.outcome !== "IDEMPOTENT_REPLAY") || typeof d.configurationId !== "string") return unknown;
  const plate = d.plate, current = d.current;
  if (!plate || !current || plate.id !== request.plateId || plate.currentConfigurationId !== current.id
    || plate.configurationRevision !== current.revision || typeof current.destinationUrl !== "string"
    || !Number.isSafeInteger(current.revision)) return unknown;
  if (d.outcome === "COMMITTED" && (current.id !== d.configurationId || current.revision !== request.baseRevision + 1
    || current.destinationUrl !== request.destinationUrl)) return unknown;
  // Um replay informa a configuracao ATUAL da placa (nunca reativa uma revisao antiga).
  return { status: "CONFIRMED", outcome: d.outcome, configurationId: d.configurationId,
    revision: current.revision as number, destinationUrl: current.destinationUrl };
}

export async function configurePlateDirect(client: RpcClient, request: ConfigurePlateDirectRequest): Promise<ConfigurationResult> {
  if (!isConfigurePlateDirectRequest(request)) return { status: "ABORTED", reason: "INVALID_REQUEST" }; // nada enviado
  let response: { data: unknown; error: RpcError };
  try {
    response = await client.rpc(configurePlateDirectRpc, {
      plate_id: request.plateId, base_revision: request.baseRevision,
      idempotency_key: request.idempotencyKey, destination_url: request.destinationUrl,
    });
  } catch {
    return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
  }
  if (response.error) return classifyConfigurationError(response.error);
  return classifyConfigurationData(response.data, request);
}
