import { randomUUID } from "node:crypto";
import { isHttpsDestination, type RpcClient } from "./plate-configuration.ts";

// Bloqueio/desbloqueio de SEGURANCA de placas (somente ADMIN_ADSCOM). Uso exclusivo do servidor
// com o cliente Supabase da sessao. Identidade, papel e organizacao nunca sao enviados.
// Bloqueio e independente do estado operacional: nada aqui ativa, reativa ou desativa placas.
export const blockPlateRpc = "nfc_block_plate";
export const unblockPlateRpc = "nfc_unblock_plate";

// Espelho EXATO de nfc_private.normalize_block_reason / is_valid_block_reason (o banco e a autoridade).
// Normalizar: NFC; cada sequencia de espacos Unicode (tab, CR, LF, NBSP...) vira um espaco;
// remover espacos nas extremidades. Nada mais e alterado (caixa, pontuacao e conteudo preservados).
const whitespaceRun = /[\t\n\v\f\r \u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+/g;
const forbidden = /[\x00-\x1F\x7F-\x9F\u00A0\u1680\u2000-\u200F\u2028-\u202F\u205F-\u2064\u2066-\u2069\u3000\uFEFF]/;

export function normalizeBlockReason(value: string): string {
  return value.normalize("NFC").replace(whitespaceRun, " ").replace(/^ +| +$/g, "");
}

// Valido somente se ja estiver normalizado: 10 a 500 caracteres (pontos de codigo), NFC, sem
// controles nem caracteres invisiveis de formatacao/bidirecionais. Nunca "conserta" o texto.
export function isValidBlockReason(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const length = [...value].length;
  return length >= 10 && length <= 500 && value === value.normalize("NFC") && !forbidden.test(value)
    && !/^ | $| {2}/.test(value);
}

export type BlockPlateRequest = { plateId: string; idempotencyKey: string; reason: string };
export type UnblockPlateRequest = { plateId: string; expectedBlockId: string; idempotencyKey: string; reason: string };

export type BlockAbortReason =
  | "INVALID_REQUEST" | "FORBIDDEN" | "STALE_BLOCK" | "IDEMPOTENCY_CONFLICT" | "INCONSISTENT"
  | "ISOLATION_UNAVAILABLE" | "TRANSACTION_ABORTED";

// CONFIRMED: banco confirmou. ABORTED: erro do banco/PostgREST (transacao desfeita).
// UNKNOWN: rede/timeout/resposta inverificavel; reconciliar reenviando o MESMO pedido (mesma
// chave e mesmo motivo), por acao explicita do usuario. Nunca ha retentativa automatica.
export type BlockResult =
  | { status: "CONFIRMED"; outcome: "COMMITTED" | "IDEMPOTENT_REPLAY"; blockId: string; released: boolean; affectedPlatesAtApply?: number }
  | { status: "ABORTED"; reason: BlockAbortReason }
  | { status: "UNKNOWN"; reason: "COMMIT_UNKNOWN" };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const idempotencyKeyPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export function isBlockPlateRequest(value: unknown): value is BlockPlateRequest {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  return typeof r.plateId === "string" && uuidPattern.test(r.plateId) && typeof r.idempotencyKey === "string"
    && idempotencyKeyPattern.test(r.idempotencyKey) && isValidBlockReason(r.reason);
}

export function isUnblockPlateRequest(value: unknown): value is UnblockPlateRequest {
  return isBlockPlateRequest(value) && typeof (value as Record<string, unknown>).expectedBlockId === "string"
    && uuidPattern.test((value as Record<string, unknown>).expectedBlockId as string);
}

// Chaves por intencao: geradas ao exibir o formulario e preservadas na reconciliacao de UNKNOWN.
export function newBlockKey(): string { return `blk-${randomUUID()}`; }
export function newUnblockKey(): string { return `ubk-${randomUUID()}`; }

const sqlStateReasons: Record<string, BlockAbortReason> = {
  "42501": "FORBIDDEN",
  PT409: "STALE_BLOCK", // ja bloqueada, ou episodio esperado nao e o aberto; HTTP 409, sem retentativa
  "40001": "STALE_BLOCK", // so chega aqui se o PostgREST esgotar suas retentativas
  "23505": "IDEMPOTENCY_CONFLICT",
  "22023": "INVALID_REQUEST",
  "23514": "INCONSISTENT",
  "23503": "INCONSISTENT",
  "55000": "ISOLATION_UNAVAILABLE",
};
const postgrestReasons: Record<string, BlockAbortReason> = { PGRST301: "FORBIDDEN", PGRST302: "FORBIDDEN", PGRST303: "FORBIDDEN" };
type RpcError = { code?: string | null; message?: string } | null;

export function classifyBlockError(error: RpcError): BlockResult {
  const code = typeof error?.code === "string" ? error.code : "";
  if (Object.hasOwn(postgrestReasons, code)) return { status: "ABORTED", reason: postgrestReasons[code] };
  if (/^[0-9A-Z]{5}$/.test(code)) return { status: "ABORTED", reason: sqlStateReasons[code] ?? "TRANSACTION_ABORTED" };
  return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
}

export function classifyBlockData(data: unknown, request: { plateId: string; expectedBlockId?: string }, operation: "BLOCK" | "UNBLOCK"): BlockResult {
  const unknown = { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" } as const;
  if (!data || typeof data !== "object") return unknown;
  const d = data as { outcome?: unknown; block?: Record<string, unknown>; plate?: Record<string, unknown> };
  const block = d.block, plate = d.plate;
  if ((d.outcome !== "COMMITTED" && d.outcome !== "IDEMPOTENT_REPLAY") || !block || !plate) return unknown;
  if (typeof block.id !== "string" || block.plateId !== request.plateId || plate.id !== request.plateId
    || typeof block.released !== "boolean") return unknown;
  if (operation === "UNBLOCK" && (block.id !== request.expectedBlockId || block.released !== true)) return unknown;
  // Um bloqueio recem-criado esta aberto (um replay pode ter sido encerrado depois).
  if (operation === "BLOCK" && d.outcome === "COMMITTED" && block.released !== false) return unknown;
  return { status: "CONFIRMED", outcome: d.outcome, blockId: block.id, released: block.released };
}

async function call(client: RpcClient, fn: string, args: Record<string, unknown>) {
  try {
    return await client.rpc(fn, args);
  } catch {
    return null;
  }
}

export async function blockPlate(client: RpcClient, request: BlockPlateRequest): Promise<BlockResult> {
  if (!isBlockPlateRequest(request)) return { status: "ABORTED", reason: "INVALID_REQUEST" }; // nada enviado
  const response = await call(client, blockPlateRpc, { plate_id: request.plateId, idempotency_key: request.idempotencyKey, reason: request.reason });
  if (!response) return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
  if (response.error) return classifyBlockError(response.error);
  return classifyBlockData(response.data, request, "BLOCK");
}

export async function unblockPlate(client: RpcClient, request: UnblockPlateRequest): Promise<BlockResult> {
  if (!isUnblockPlateRequest(request)) return { status: "ABORTED", reason: "INVALID_REQUEST" };
  const response = await call(client, unblockPlateRpc, { plate_id: request.plateId, expected_block_id: request.expectedBlockId,
    idempotency_key: request.idempotencyKey, reason: request.reason });
  if (!response) return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
  if (response.error) return classifyBlockError(response.error);
  return classifyBlockData(response.data, request, "UNBLOCK");
}

// ===== Bloqueio de DESTINO (incremento 6): URL canonica, comparacao exata, dentro da organizacao =====
export const blockDestinationRpc = "nfc_block_destination";
export const unblockDestinationRpc = "nfc_unblock_destination";

export type BlockDestinationRequest = { organizationId: string; destinationUrl: string; idempotencyKey: string; reason: string };
export type UnblockDestinationRequest = { organizationId: string; expectedBlockId: string; idempotencyKey: string; reason: string };

export function isBlockDestinationRequest(value: unknown): value is BlockDestinationRequest {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  return typeof r.organizationId === "string" && uuidPattern.test(r.organizationId) && isHttpsDestination(r.destinationUrl)
    && typeof r.idempotencyKey === "string" && idempotencyKeyPattern.test(r.idempotencyKey) && isValidBlockReason(r.reason);
}

export function isUnblockDestinationRequest(value: unknown): value is UnblockDestinationRequest {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  return typeof r.organizationId === "string" && uuidPattern.test(r.organizationId)
    && typeof r.expectedBlockId === "string" && uuidPattern.test(r.expectedBlockId)
    && typeof r.idempotencyKey === "string" && idempotencyKeyPattern.test(r.idempotencyKey) && isValidBlockReason(r.reason);
}

export function newDestinationBlockKey(): string { return `dbk-${randomUUID()}`; }
export function newDestinationUnblockKey(): string { return `dub-${randomUUID()}`; }

export function classifyDestinationBlockData(data: unknown, request: { organizationId: string; expectedBlockId?: string }, operation: "BLOCK" | "UNBLOCK"): BlockResult {
  const unknown = { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" } as const;
  if (!data || typeof data !== "object") return unknown;
  const d = data as { outcome?: unknown; block?: Record<string, unknown> };
  const block = d.block;
  if ((d.outcome !== "COMMITTED" && d.outcome !== "IDEMPOTENT_REPLAY") || !block) return unknown;
  if (typeof block.id !== "string" || block.organizationId !== request.organizationId || block.targetType !== "DESTINATION"
    || typeof block.released !== "boolean" || !Number.isSafeInteger(block.affectedPlatesAtApply) || (block.affectedPlatesAtApply as number) < 0) return unknown;
  if (operation === "UNBLOCK" && (block.id !== request.expectedBlockId || block.released !== true)) return unknown;
  if (operation === "BLOCK" && d.outcome === "COMMITTED" && block.released !== false) return unknown;
  return { status: "CONFIRMED", outcome: d.outcome, blockId: block.id, released: block.released, affectedPlatesAtApply: block.affectedPlatesAtApply as number };
}

export async function blockDestination(client: RpcClient, request: BlockDestinationRequest): Promise<BlockResult> {
  if (!isBlockDestinationRequest(request)) return { status: "ABORTED", reason: "INVALID_REQUEST" }; // nada enviado
  const response = await call(client, blockDestinationRpc, { organization_id: request.organizationId, destination_url: request.destinationUrl,
    idempotency_key: request.idempotencyKey, reason: request.reason });
  if (!response) return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
  if (response.error) return classifyBlockError(response.error);
  return classifyDestinationBlockData(response.data, request, "BLOCK");
}

export async function unblockDestination(client: RpcClient, request: UnblockDestinationRequest): Promise<BlockResult> {
  if (!isUnblockDestinationRequest(request)) return { status: "ABORTED", reason: "INVALID_REQUEST" };
  const response = await call(client, unblockDestinationRpc, { organization_id: request.organizationId, expected_block_id: request.expectedBlockId,
    idempotency_key: request.idempotencyKey, reason: request.reason });
  if (!response) return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
  if (response.error) return classifyBlockError(response.error);
  return classifyDestinationBlockData(response.data, request, "UNBLOCK");
}
