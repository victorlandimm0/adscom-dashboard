import { isActivationSourceStatus, type ActivationResult, type ActivationSourceStatus } from "./plate-lifecycle.ts";

// Fluxo administrativo revisar -> confirmar da ativacao/reativacao. Sem regra de negocio
// propria: a autorizacao e as precondicoes finais sao do banco (RPC nfc_activate_plate).

export type ActivationStatus =
  | "plate-activated" | "plate-reactivated" | "activation-replayed" | "activation-stale" | "activation-precondition" | "activation-blocked"
  | "activation-key-conflict" | "activation-forbidden" | "activation-not-eligible" | "activation-confirmation-required"
  | "activation-invalid" | "activation-failed";

export function activationStatusFor(result: Exclude<ActivationResult, { status: "UNKNOWN" }>): ActivationStatus {
  if (result.status === "CONFIRMED") {
    if (result.outcome === "IDEMPOTENT_REPLAY") return "activation-replayed";
    return result.fromStatus === "INACTIVE" ? "plate-reactivated" : "plate-activated";
  }
  switch (result.reason) {
    case "STALE_STATE": return "activation-stale";
    case "PRECONDITION_FAILED": return "activation-precondition";
    case "BLOCKED": return "activation-blocked";
    case "IDEMPOTENCY_CONFLICT": return "activation-key-conflict";
    case "FORBIDDEN": return "activation-forbidden";
    case "INVALID_REQUEST": return "activation-invalid";
    default: return "activation-failed";
  }
}

// Mensagens sem prometer redirecionamento publico: o resolver NFC ainda nao existe.
export const activationMessages: Record<ActivationStatus, { text: string; success: boolean }> = {
  "plate-activated": { text: "Placa ativada. Os clientes da empresa já podem configurar o destino desta placa.", success: true },
  "plate-reactivated": { text: "Placa reativada. Os clientes da empresa já podem configurar o destino desta placa.", success: true },
  "activation-replayed": { text: "Esta ativação já havia sido concluída. Nada foi duplicado.", success: true },
  "activation-stale": { text: "O estado ou a configuração da placa mudou desde a revisão. Confira os dados atuais e revise novamente.", success: false },
  "activation-precondition": { text: "A placa precisa de um destino HTTPS válido publicado antes da ativação.", success: false },
  "activation-blocked": { text: "A placa ou o seu destino vigente está bloqueado por segurança, e a placa não pode ser ativada ou reativada. Remover o bloqueio não ativa a placa.", success: false },
  "activation-key-conflict": { text: "Esta confirmação já foi usada para outra operação. Revise novamente antes de confirmar.", success: false },
  "activation-forbidden": { text: "Você não tem permissão para ativar esta placa.", success: false },
  "activation-not-eligible": { text: "Somente placas Preparadas ou Inativas podem ser ativadas.", success: false },
  "activation-confirmation-required": { text: "Confirme a ativação para continuar.", success: false },
  "activation-invalid": { text: "Revisão inválida ou incompleta. Revise a placa novamente.", success: false },
  "activation-failed": { text: "Não foi possível ativar a placa. Nenhuma alteração foi confirmada; tente novamente.", success: false },
};

export function isActivationStatus(value: unknown): value is ActivationStatus {
  return typeof value === "string" && Object.hasOwn(activationMessages, value);
}

export type ActivationReview = { plateId: string; expectedStatus: ActivationSourceStatus; baseConfigurationRevision: number; idempotencyKey: string; unknown: boolean };
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const keyPattern = /^act-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const revisionPattern = /^(0|[1-9][0-9]{0,15})$/;

// A revisao viaja na URL da propria pagina administrativa (sem segredo). Tudo e revalidado
// aqui, na action e no banco: a URL nunca concede autorizacao.
export function activationReviewSearch(review: Omit<ActivationReview, "unknown">, unknown = false): string {
  const params = new URLSearchParams({ activate: review.plateId, from: review.expectedStatus,
    base: String(review.baseConfigurationRevision), key: review.idempotencyKey });
  if (unknown) params.set("result", "unknown");
  return `?${params.toString()}`;
}

export function parseActivationReview(search: Record<string, string | string[] | undefined>): ActivationReview | null {
  const one = (name: string) => (typeof search[name] === "string" ? search[name] as string : undefined);
  const plateId = one("activate"), from = one("from"), base = one("base"), key = one("key");
  if (!plateId || !uuidPattern.test(plateId) || !isActivationSourceStatus(from) || !base || !revisionPattern.test(base)
    || !key || !keyPattern.test(key)) return null;
  const baseConfigurationRevision = Number(base);
  if (!Number.isSafeInteger(baseConfigurationRevision)) return null;
  return { plateId, expectedStatus: from, baseConfigurationRevision, idempotencyKey: key, unknown: one("result") === "unknown" };
}
