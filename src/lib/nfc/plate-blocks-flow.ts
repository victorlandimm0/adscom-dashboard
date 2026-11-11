import { isValidBlockReason, type BlockResult } from "./plate-blocks.ts";

// Fluxo administrativo de bloqueio/desbloqueio: formulario unico com confirmacao (E12).
// Autorizacao e regras finais sao do banco. Mensagens nunca repetem o motivo informado.

export type BlockStatus =
  | "block-applied" | "block-released" | "block-replayed" | "block-stale" | "block-key-conflict"
  | "block-invalid-reason" | "block-confirmation-required" | "block-forbidden" | "block-invalid"
  | "block-failed" | "block-unknown";

export function blockStatusFor(result: Exclude<BlockResult, { status: "UNKNOWN" }>, operation: "BLOCK" | "UNBLOCK"): BlockStatus {
  if (result.status === "CONFIRMED") {
    if (result.outcome === "IDEMPOTENT_REPLAY") return "block-replayed";
    return operation === "BLOCK" ? "block-applied" : "block-released";
  }
  switch (result.reason) {
    case "STALE_BLOCK": return "block-stale";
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
