import { getOrganizationContext } from "@/lib/organizations/context";
import { createClient } from "@/lib/supabase/server";
import { completeList } from "@/lib/admin/complete-list";
import { plateStatusLabel } from "@/lib/nfc/status";

export default async function NfcPage() {
  // A página valida sessão/contexto; o layout não é a barreira de autorização.
  const { loadFailed, currentOrganization } = await getOrganizationContext();
  return (
    <section aria-labelledby="page-title">
      <p className="text-xs font-semibold uppercase tracking-widest text-teal-800">ADSCOM Dashboard</p>
      <h1 id="page-title" className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">NFC</h1>
      {!loadFailed && currentOrganization && <PlateList organizationId={currentOrganization.id} />}
    </section>
  );
}

async function PlateList({ organizationId }: { organizationId: string }) {
  const supabase = await createClient();
  // O filtro define o contexto; RLS reaplica vínculo/papel atual a cada consulta.
  const plates = await completeList((from, to) => supabase.from("nfc_plates")
    .select("id, location_id, public_code, status", { count: "exact" })
    .eq("organization_id", organizationId).order("created_at").order("id").range(from, to));
  const locations = await completeList((from, to) => supabase.from("locations").select("id, name", { count: "exact" })
    .eq("organization_id", organizationId).order("name").order("id").range(from, to));
  if (plates.error) return <p role="alert" className="mt-8 text-red-700">Não foi possível carregar as placas. Tente novamente.</p>;
  if (plates.data.length === 0) return (
    <div className="mt-8 rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
      <p className="font-medium text-slate-800">Nenhuma placa NFC cadastrada</p>
      <p className="mt-2 max-w-2xl leading-relaxed text-slate-600">As placas são cadastradas pela equipe ADSCOM. Quando houver placas vinculadas à sua empresa, elas aparecerão aqui.</p>
    </div>
  );
  return (
    <>
      <p className="mt-4 max-w-2xl text-sm text-slate-600">Placas cadastradas pela ADSCOM para esta empresa. A ativação e a configuração dos destinos serão disponibilizadas em etapas futuras.</p>
      <ul className="mt-6 space-y-4">
        {plates.data.map(plate => {
          const location = locations.error ? undefined : locations.data.find(item => item.id === plate.location_id);
          return <li key={plate.id} className="rounded-xl border border-slate-200 bg-white p-6">
            <p className="break-all font-mono font-medium" data-testid="plate-code">{plate.public_code}</p>
            <p className="mt-2 text-sm">Estado: {plateStatusLabel(plate.status)}</p>
            <p className="mt-1 break-words text-sm text-slate-600">{plate.location_id === null ? "Sem unidade" : `Unidade — ${location?.name ?? "unidade indisponível"}`}</p>
          </li>;
        })}
      </ul>
    </>
  );
}
