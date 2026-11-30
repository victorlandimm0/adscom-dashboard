// Configurações (Ecossistema, Etapa 2, 27/11/2026): resumo das unidades e das placas, só leitura.
// Recebe linhas já autorizadas pela RLS; não consulta nada nem decide permissões.

export type UnitRow = { id: string; name: string; created_at: string };
export type PlateUnitRow = { location_id: string | null; status: string };
export type UnitSummary = { id: string; name: string; createdAt: string; plates: number; active: number };

const byName = new Intl.Collator("pt-BR", { sensitivity: "base" });

export function summarizeUnits(locations: UnitRow[], plates: PlateUnitRow[]) {
  const known = new Map(locations.map(location => [location.id, { plates: 0, active: 0 }]));
  let unassigned = 0;
  let activePlates = 0;
  for (const plate of plates) {
    const active = plate.status === "ACTIVE";
    if (active) activePlates++;
    const unit = plate.location_id ? known.get(plate.location_id) : undefined;
    if (!unit) { unassigned++; continue; }
    unit.plates++;
    if (active) unit.active++;
  }
  const units: UnitSummary[] = locations
    .map(location => ({ id: location.id, name: location.name, createdAt: location.created_at, ...known.get(location.id)! }))
    .sort((a, b) => byName.compare(a.name, b.name));
  return { units, unassigned, totalPlates: plates.length, activePlates };
}
