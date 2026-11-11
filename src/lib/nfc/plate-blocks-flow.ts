import { isValidBlockReason, type BlockResult } from "./plate-blocks.ts";
import { isHttpsDestination } from "./plate-configuration.ts";

// Fluxo administrativo de bloqueio/desbloqueio: formulario unico com confirmacao (E12).
// Autorizacao e regras finais sao do banco. Mensagens nunca repetem o motivo informado.

export type BlockStatus =
  | "block-applied" | "block-released" | "block-replayed" | "block-stale" | "block-key-conflict"
  | "block-invalid-reason" | "block-confirmation-required" | "block-forbidden" | "block-invalid"
  | "block-failed" | "block-unknown" | "block-unknown-manual"
  | "destination-block-applied" | "destination-block-released" | "destination-block-stale" | "destination-block-invalid-url";

export function blockStatusFor(result: Exclude<BlockResult, { status: "UNKNOWN" }>, operation: "BLOCK" | "UNBLOCK", target: "PLATE" | "DESTINATION" = "PLATE"): BlockStatus {
  const destination = target === "DESTINATION";
  if (result.status === "CONFIRMED") {
    if (result.outcome === "IDEMPOTENT_REPLAY") return "block-replayed";
    if (destination) return operation === "BLOCK" ? "destination-block-applied" : "destination-block-released";
    return operation === "BLOCK" ? "block-applied" : "block-released";
  }
  switch (result.reason) {
    case "STALE_BLOCK": return destination ? "destination-block-stale" : "block-stale";
    case "IDEMPOTENCY_CONFLICT": return "block-key-conflict";
    case "FORBIDDEN": return "block-forbidden";
    case "INVALID_REQUEST": return "block-invalid";
    default: return "block-failed";
  }
}

export const blockMessages: Record<BlockStatus, { text: string; success: boolean }> = {
  "block-applied": { text: "Placa bloqueada por segurança. O estado operacional não foi alterado.", success: true },
  "block-released": { text: "Bloqueio de segurança removido. A placa não foi ativada nem reativada.", success: true },
  "block-replayed": { text: "Esta operação já havia sido concluída. Nada foi duplicado.", success: true },
  "block-stale": { text: "A situação de bloqueio desta placa mudou desde que a página foi carregada. Confira a situação atual e tente novamente.", success: false },
  "block-key-conflict": { text: "Esta confirmação já foi usada com outro motivo ou em outra operação. Atualize a página e tente novamente.", success: false },
  "block-invalid-reason": { text: "Informe um motivo entre 10 e 500 caracteres, sem caracteres de controle ou invisíveis.", success: false },
  "block-confirmation-required": { text: "Marque a confirmação para continuar.", success: false },
  "block-forbidden": { text: "Você não tem permissão para bloquear ou desbloquear esta placa.", success: false },
  "block-invalid": { text: "Solicitação inválida ou incompleta. Atualize a página e tente novamente.", success: false },
  "block-failed": { text: "Não foi possível concluir a operação. Nenhuma alteração foi confirmada; tente novamente.", success: false },
  "block-unknown-manual": { text: "Não foi possível confirmar o resultado da operação de bloqueio, e os dados da solicitação não puderam ser guardados com segurança para reconciliação. Confira a situação atual abaixo antes de repetir a operação; o sistema impede bloqueios e desbloqueios duplicados.", success: false },
  "destination-block-applied": { text: "Destino bloqueado por segurança nesta empresa. Estados das placas e configurações publicadas não foram alterados.", success: true },
  "destination-block-released": { text: "Bloqueio de segurança do destino removido. Nenhuma placa foi ativada ou reativada.", success: true },
  "destination-block-stale": { text: "A situação de bloqueio deste destino mudou desde que a página foi carregada. Confira a lista atual e tente novamente.", success: false },
  "destination-block-invalid-url": { text: "Informe uma URL HTTPS completa no formato canônico: domínio em minúsculas, barra após o domínio, sem porta, credenciais, # ou caracteres comuns codificados.", success: false },
  "block-unknown": { text: "Não foi possível confirmar o resultado da operação de bloqueio. Confira a situação da placa abaixo antes de confirmar novamente.", success: false },
};

export function isBlockStatus(value: unknown): value is BlockStatus {
  return typeof value === "string" && Object.hasOwn(blockMessages, value);
}

// Parametros originais de um pedido com resultado UNKNOWN (mesma chave e mesmo motivo normalizado).
// Armazenados SOMENTE cifrados e autenticados (src/lib/nfc/pending-block-cookie.ts); nunca autorizam nada.
export type PendingBlock = { operation: "BLOCK" | "UNBLOCK"; organizationId: string; plateId: string; expectedBlockId: string | null; idempotencyKey: string; reason: string };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const blockKeyPattern = /^blk-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const unblockKeyPattern = /^ubk-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isPendingBlock(value: unknown): value is PendingBlock {
  if (!value || typeof value !== "object") return false;
  const p = value as Record<string, unknown>;
  if (typeof p.organizationId !== "string" || !uuidPattern.test(p.organizationId)
    || typeof p.plateId !== "string" || !uuidPattern.test(p.plateId)
    || typeof p.idempotencyKey !== "string" || !isValidBlockReason(p.reason)) return false;
  if (p.operation === "BLOCK") return p.expectedBlockId === null && blockKeyPattern.test(p.idempotencyKey);
  return p.operation === "UNBLOCK" && typeof p.expectedBlockId === "string" && uuidPattern.test(p.expectedBlockId)
    && unblockKeyPattern.test(p.idempotencyKey);
}

// Pendencia de bloqueio/desbloqueio de DESTINO (incremento 6). Mesmas garantias da pendencia de placa.
export type PendingDestinationBlock = {
  target: "DESTINATION"; operation: "BLOCK" | "UNBLOCK"; organizationId: string; destinationUrl: string | null;
  expectedBlockId: string | null; idempotencyKey: string; reason: string;
};
export type AnyPendingBlock = PendingBlock | PendingDestinationBlock;

const destinationBlockKeyPattern = /^dbk-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const destinationUnblockKeyPattern = /^dub-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isPendingDestinationBlock(value: unknown): value is PendingDestinationBlock {
  if (!value || typeof value !== "object") return false;
  const p = value as Record<string, unknown>;
  if (p.target !== "DESTINATION" || typeof p.organizationId !== "string" || !uuidPattern.test(p.organizationId)
    || typeof p.idempotencyKey !== "string" || !isValidBlockReason(p.reason)) return false;
  // Bloqueio guarda a URL; desbloqueio guarda o episodio exato (a URL nao e necessaria).
  if (p.operation === "BLOCK") return isHttpsDestination(p.destinationUrl) && p.expectedBlockId === null && destinationBlockKeyPattern.test(p.idempotencyKey);
  return p.operation === "UNBLOCK" && p.destinationUrl === null && typeof p.expectedBlockId === "string" && uuidPattern.test(p.expectedBlockId)
    && destinationUnblockKeyPattern.test(p.idempotencyKey);
}

export function isAnyPendingBlock(value: unknown): value is AnyPendingBlock {
  return isPendingDestinationBlock(value) || (isPendingBlock(value) && !Object.hasOwn(value as object, "target"));
}
