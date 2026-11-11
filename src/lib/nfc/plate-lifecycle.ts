import { randomUUID } from "node:crypto";
import type { RpcClient } from "./plate-configuration.ts";

// Ativacao (PREPARED -> ACTIVE) e reativacao (INACTIVE -> ACTIVE) de placas. Uso exclusivo do
// servidor com o cliente Supabase da sessao (JWT do proprio usuario). Identidade, papel e
// organizacao NUNCA sao enviados: o banco os deriva. Uma chamada = uma transacao (RPC unica).
// Bloqueio de seguranca de PLACA e verificado pela RPC (PT423); bloqueio de DESTINO ainda nao existe (D1).
export const activatePlateRpc = "nfc_activate_plate";

export type ActivationSourceStatus = "PREPARED" | "INACTIVE";

export type ActivatePlateRequest = {
  plateId: string;
  expectedStatus: ActivationSourceStatus;
  baseConfigurationRevision: number;
  idempotencyKey: string;
};

export type ActivationAbortReason =
  | "INVALID_REQUEST" | "FORBIDDEN" | "STALE_STATE" | "PRECONDITION_FAILED" | "BLOCKED" | "IDEMPOTENCY_CONFLICT"
  | "INCONSISTENT" | "ISOLATION_UNAVAILABLE" | "TRANSACTION_ABORTED";

// CONFIRMED: banco confirmou. ABORTED: banco/PostgREST respondeu erro (transacao desfeita).
// UNKNOWN: timeout, rede ou resposta inverificavel; reenviar o MESMO pedido reconcilia por replay.
export type ActivationResult =
  | { status: "CONFIRMED"; outcome: "COMMITTED" | "IDEMPOTENT_REPLAY"; transitionId: string; fromStatus: ActivationSourceStatus; lifecycleRevision: number }
  | { status: "ABORTED"; reason: ActivationAbortReason }
  | { status: "UNKNOWN"; reason: "COMMIT_UNKNOWN" };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const idempotencyKeyPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export function isActivationSourceStatus(value: unknown): value is ActivationSourceStatus {
  return value === "PREPARED" || value === "INACTIVE";
}

export function isActivatePlateRequest(value: unknown): value is ActivatePlateRequest {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  return typeof r.plateId === "string" && uuidPattern.test(r.plateId) && isActivationSourceStatus(r.expectedStatus)
    && Number.isSafeInteger(r.baseConfigurationRevision) && (r.baseConfigurationRevision as number) >= 0
    && typeof r.idempotencyKey === "string" && idempotencyKeyPattern.test(r.idempotencyKey);
}

// Chave por intencao de ativacao: gerar na revisao e reutilizar em reenvios do mesmo pedido.
export function newActivationKey(): string {
  return `act-${randomUUID()}`;
}

const sqlStateReasons: Record<string, ActivationAbortReason> = {
  "42501": "FORBIDDEN",
  PT409: "STALE_STATE", // estado/revisao mudou ou placa ja ativa; HTTP 409, nunca retentado
  PT422: "PRECONDITION_FAILED", // sem configuracao vigente utilizavel
  PT423: "BLOCKED", // placa com bloqueio de seguranca vigente (incremento 5)
  "40001": "STALE_STATE", // so chega aqui se o PostgREST esgotar suas retentativas
  "23505": "IDEMPOTENCY_CONFLICT",
  "22023": "INVALID_REQUEST",
  "23514": "INCONSISTENT",
  "23503": "INCONSISTENT",
  "55000": "ISOLATION_UNAVAILABLE",
};
const postgrestReasons: Record<string, ActivationAbortReason> = { PGRST301: "FORBIDDEN", PGRST302: "FORBIDDEN", PGRST303: "FORBIDDEN" };

type RpcError = { code?: string | null; message?: string } | null;

export function classifyActivationError(error: RpcError): ActivationResult {
  const code = typeof error?.code === "string" ? error.code : "";
  if (Object.hasOwn(postgrestReasons, code)) return { status: "ABORTED", reason: postgrestReasons[code] };
  if (/^[0-9A-Z]{5}$/.test(code)) return { status: "ABORTED", reason: sqlStateReasons[code] ?? "TRANSACTION_ABORTED" };
  return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
}

export function classifyActivationData(data: unknown, request: ActivatePlateRequest): ActivationResult {
  const unknown = { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" } as const;
  if (!data || typeof data !== "object") return unknown;
  const d = data as { outcome?: unknown; plate?: Record<string, unknown>; transition?: Record<string, unknown> };
  const plate = d.plate, transition = d.transition;
  if ((d.outcome !== "COMMITTED" && d.outcome !== "IDEMPOTENT_REPLAY") || !plate || !transition) return unknown;
  if (plate.id !== request.plateId || typeof transition.id !== "string" || transition.toStatus !== "ACTIVE"
    || transition.fromStatus !== request.expectedStatus || transition.configurationRevision !== request.baseConfigurationRevision
    || !Number.isSafeInteger(transition.lifecycleRevision) || (transition.lifecycleRevision as number) < 1) return unknown;
  // Um COMMITTED deixa a placa exatamente no estado da transicao recem-criada.
  if (d.outcome === "COMMITTED" && (plate.status !== "ACTIVE" || plate.lifecycleRevision !== transition.lifecycleRevision)) return unknown;
  return { status: "CONFIRMED", outcome: d.outcome, transitionId: transition.id,
    fromStatus: request.expectedStatus, lifecycleRevision: transition.lifecycleRevision as number };
}

export async function activatePlate(client: RpcClient, request: ActivatePlateRequest): Promise<ActivationResult> {
  if (!isActivatePlateRequest(request)) return { status: "ABORTED", reason: "INVALID_REQUEST" }; // nada enviado
  let response: { data: unknown; error: RpcError };
  try {
    response = await client.rpc(activatePlateRpc, {
      plate_id: request.plateId, expected_status: request.expectedStatus,
      base_configuration_revision: request.baseConfigurationRevision, idempotency_key: request.idempotencyKey,
    });
  } catch {
    return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
  }
  if (response.error) return classifyActivationError(response.error);
  return classifyActivationData(response.data, request);
}
