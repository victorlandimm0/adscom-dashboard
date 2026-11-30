// V12, incremento 2: qual painel ("Menu Digital" ou "Link direto") a página da placa abre primeiro.
// Só decide a apresentação inicial: os dois formulários continuam no HTML e as actions/regras não mudam.
// Prioridade: 1) o fluxo que acabou de falhar (erro ou revisão vencida), para o usuário corrigir ali;
// 2) o destino efetivamente publicado na placa; 3) sem destino, Menu Digital apenas se existir menu
// PUBLICADO disponível para escolher (menu publicado não é o mesmo que menu associado a esta placa).

export type DestinationMode = "menu" | "direct";
export type PublishedMode = "MENU" | "DIRECT" | null;

export function destinationErrorContext({ directFailure, menuFailure, staleDirectReview, staleMenuReview }: {
  directFailure: boolean; menuFailure: boolean; staleDirectReview: boolean; staleMenuReview: boolean;
}): DestinationMode | null {
  if (directFailure || staleDirectReview) return "direct";
  if (menuFailure || staleMenuReview) return "menu";
  return null;
}

export function initialDestinationMode({ currentMode, errorContext, hasPublishedMenus }: {
  currentMode: PublishedMode; errorContext: DestinationMode | null; hasPublishedMenus: boolean;
}): DestinationMode {
  if (errorContext) return errorContext;
  if (currentMode === "MENU") return "menu";
  if (currentMode === "DIRECT") return "direct";
  return hasPublishedMenus ? "menu" : "direct";
}
