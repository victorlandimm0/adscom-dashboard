import Link from "next/link";
import { getOrganizationContext } from "@/lib/organizations/context";
import { createClient } from "@/lib/supabase/server";
import { completeList } from "@/lib/admin/complete-list";
import { plateStatusLabel } from "@/lib/nfc/status";
import { configurationMessages } from "@/lib/nfc/plate-configuration-flow";

export default async function NfcPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // A página valida sessão/contexto; o layout não é a barreira de autorização.
  const { loadFailed, currentOrganization } = await getOrganizationContext();
  const { status } = await searchParams;
  return (
    <section aria-labelledby="page-title">
      <p className="text-xs font-semibold uppercase tracking-widest text-teal-800">ADSCOM Dashboard</p>
      <h1 id="page-title" className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">NFC</h1>
      {status === "unavailable" && (
        <p role="alert" data-testid="configuration-feedback" className="mt-6 rounded-lg border border-red-200 bg-white p-4 text-sm text-red-800">{configurationMessages.unavailable.text}</p>
      )}
      {!loadFailed && currentOrganization && <PlateList organizationId={currentOrganization.id} />}
    </section>
  );
}

async function PlateList({ organizationId }: { organizationId: string }) {
  const supabase = await createClient();
  // O filtro define o contexto; RLS reaplica vínculo/papel atual a cada consulta.
  const plates = await completeList((from, to) => supabase.from("nfc_plates")
    .select("id, location_id, public_code, status, current_configuration_id", { count: "exact" })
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
  const destinations = await currentDestinations(supabase, organizationId,
    plates.data.flatMap(plate => plate.current_configuration_id ? [plate.current_configuration_id] : []));
  return (
    <>
      <p className="mt-4 max-w-2xl text-sm text-slate-600">Placas cadastradas pela ADSCOM para esta empresa. Abra uma placa para ver o destino publicado e revisar um novo destino. A ativação é feita pela equipe ADSCOM.</p>
      <ul className="mt-6 space-y-4">
        {plates.data.map(plate => {
          const location = locations.error ? undefined : locations.data.find(item => item.id === plate.location_id);
          const destination = plate.current_configuration_id ? destinations?.get(plate.current_configuration_id) : undefined;
          return <li key={plate.id} className="rounded-xl border border-slate-200 bg-white p-6">
            <p className="break-all font-mono font-medium" data-testid="plate-code">{plate.public_code}</p>
            <p className="mt-2 text-sm">Estado: {plateStatusLabel(plate.status)}</p>
            <p className="mt-1 break-words text-sm text-slate-600">{plate.location_id === null ? "Sem unidade" : `Unidade — ${location?.name ?? "unidade indisponível"}`}</p>
            <p className="mt-1 break-all text-sm text-slate-600" data-testid="plate-destination">
              {plate.current_configuration_id === null ? "Nenhum destino publicado" : destination ? `Destino — ${destination}` : "Destino indisponível no momento"}
            </p>
            <Link href={`/app/nfc/${plate.id}`} prefetch={false}
              className="mt-4 inline-flex min-h-11 items-center rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-medium text-teal-800 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-teal-700">
              Ver configuração<span className="sr-only"> da placa {plate.public_code}</span>
            </Link>
          </li>;
        })}
      </ul>
    </>
  );
}

// Somente destinos ATUAIS (current_configuration_id), em lotes para limitar o tamanho da URL.
async function currentDestinations(supabase: Awaited<ReturnType<typeof createClient>>, organizationId: string, ids: string[]) {
  const map = new Map<string, string>();
  for (let index = 0; index < ids.length; index += 100) {
    const result = await supabase.from("nfc_plate_configurations").select("id, destination_url")
      .eq("organization_id", organizationId).in("id", ids.slice(index, index + 100));
    if (result.error) return undefined;
    for (const row of result.data) map.set(row.id, row.destination_url);
  }
  return map;
}
