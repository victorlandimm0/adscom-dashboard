// Estados aprovados em Q3.2. ACTIVE é alcançado por ativação/reativação (ADMIN_ADSCOM);
// INACTIVE só existe por fixture até a desativação ser implementada.
export const plateStatusLabels: Record<string, string> = {
  PREPARED: "Preparada",
  ACTIVE: "Ativa",
  INACTIVE: "Inativa",
};

export function plateStatusLabel(status: string) {
  return plateStatusLabels[status] ?? "Estado desconhecido";
}
