import type { PlateMenuResult } from "./plate-menu-configuration.ts";

// Fluxo de interface selecionar -> revisar -> confirmar para usar um Menu Digital na placa (08D.2).
// Sem regra de negocio propria: a autorizacao, o menu publicado/da mesma empresa e a disponibilidade em placa ACTIVE
// sao decididos pela RPC nfc_configure_plate_menu. A URL de revisao nunca concede autorizacao.

export type PlateMenuReview = { menuId: string; baseRevision: number; idempotencyKey: string; unknown: boolean };
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const keyPattern = /^plate-menu-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const revisionPattern = /^(0|[1-9][0-9]{0,15})$/;

export function menuReviewSearch(review: Omit<PlateMenuReview, "unknown">, unknown = false): string {
  const params = new URLSearchParams({ step: "menu-review", menu: review.menuId, base: String(review.baseRevision), key: review.idempotencyKey });
  if (unknown) params.set("result", "unknown");
  return `?${params.toString()}`;
}

export function parseMenuReview(search: Record<string, string | string[] | undefined>): PlateMenuReview | null {
  const one = (name: string) => (typeof search[name] === "string" ? search[name] as string : undefined);
  const menu = one("menu"), base = one("base"), key = one("key");
  if (one("step") !== "menu-review" || !menu || !uuidPattern.test(menu) || !base || !revisionPattern.test(base) || !key || !keyPattern.test(key)) return null;
  const baseRevision = Number(base);
  if (!Number.isSafeInteger(baseRevision)) return null;
  return { menuId: menu, baseRevision, idempotencyKey: key, unknown: one("result") === "unknown" };
}

export type PlateMenuStatus =
  | "menu-configured" | "menu-replayed" | "menu-revision-conflict" | "menu-idempotency-conflict" | "menu-forbidden"
  | "menu-unavailable" | "menu-blocked" | "menu-invalid" | "menu-confirmation-required" | "menu-not-allowed" | "menu-failed";

export function plateMenuStatusFor(result: Exclude<PlateMenuResult, { status: "UNKNOWN" }>): PlateMenuStatus {
  if (result.status === "CONFIRMED") return result.outcome === "COMMITTED" ? "menu-configured" : "menu-replayed";
  switch (result.reason) {
    case "REVISION_CONFLICT": return "menu-revision-conflict";
    case "IDEMPOTENCY_CONFLICT": return "menu-idempotency-conflict";
    case "FORBIDDEN": return "menu-forbidden";
    case "MENU_UNAVAILABLE": return "menu-unavailable";
    case "DESTINATION_BLOCKED": return "menu-blocked";
    case "INVALID_REQUEST": return "menu-invalid";
    default: return "menu-failed";
  }
}

// Mensagens para CLIENTE/ADMIN: nunca revelam motivo, autoria ou detalhes de bloqueios.
export const plateMenuMessages: Record<PlateMenuStatus, { text: string; success: boolean }> = {
  "menu-configured": { text: "Menu Digital associado. A placa segue a versão publicada deste menu e as próximas publicações dele.", success: true },
  "menu-replayed": { text: "Esta associação já havia sido concluída. Nada foi duplicado.", success: true },
  "menu-revision-conflict": { text: "A configuração desta placa mudou desde a sua revisão. Nada foi alterado; confira a configuração atual e revise novamente.", success: false },
  "menu-idempotency-conflict": { text: "Esta confirmação já foi usada para outra alteração. Revise novamente antes de confirmar.", success: false },
  "menu-forbidden": { text: "Você não tem permissão para alterar o modo desta placa.", success: false },
  "menu-unavailable": { text: "Este menu não está pronto para esta placa: ele precisa estar publicado e, em placa ativa, ter ao menos um botão disponível. Nada foi alterado.", success: false },
  "menu-blocked": { text: "Os destinos deste menu estão indisponíveis por segurança. Nada foi alterado.", success: false },
  "menu-invalid": { text: "Pedido inválido. Nada foi alterado; selecione o menu novamente.", success: false },
  "menu-confirmation-required": { text: "Marque a confirmação para usar o menu nesta placa.", success: false },
  "menu-not-allowed": { text: "A configuração desta placa fica disponível após a ativação pela equipe ADSCOM.", success: false },
  "menu-failed": { text: "Não foi possível alterar o modo da placa. Nada foi confirmado; tente novamente.", success: false },
};

export function isPlateMenuStatus(value: unknown): value is PlateMenuStatus {
  return typeof value === "string" && Object.hasOwn(plateMenuMessages, value);
}
