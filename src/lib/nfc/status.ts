// Estados aprovados em Q3.2. Neste incremento apenas PREPARED é alcançável.
export const plateStatusLabels: Record<string, string> = {
  PREPARED: "Preparada",
  ACTIVE: "Ativa",
  INACTIVE: "Inativa",
};

export function plateStatusLabel(status: string) {
  return plateStatusLabels[status] ?? "Estado desconhecido";
}
