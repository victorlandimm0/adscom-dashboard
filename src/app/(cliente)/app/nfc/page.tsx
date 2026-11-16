import Link from "next/link";
import { getOrganizationContext } from "@/lib/organizations/context";
import { createClient } from "@/lib/supabase/server";
import { completeList } from "@/lib/admin/complete-list";
import { plateStatusLabel } from "@/lib/nfc/status";
import { configurationMessages } from "@/lib/nfc/plate-configuration-flow";
import { describeConfiguration, loadCurrentConfigurations } from "@/lib/nfc/plate-configuration-view";
import { NfcTabs } from "./tabs";
import { buttonClass } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";
import { EmptyState, PageHeader } from "@/components/ui/layout";
import { Badge, noticeClass } from "@/components/ui/status";
import { plateStatusTone } from "@/components/ui/nfc";

export default async function NfcPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  // A página valida sessão/contexto; o layout não é a barreira de autorização.
  const { loadFailed, currentOrganization } = await getOrganizationContext();
  const { status } = await searchParams;
  return (
    <section aria-labelledby="page-title">
      <PageHeader title="NFC" description="Placas NFC e Menus Digitais da empresa.">
        <NfcTabs active="plates" />
      </PageHeader>
      {status === "unavailable" && (
        <p role="alert" data-testid="configuration-feedback" className={noticeClass("danger", "mb-8")}>{configurationMessages.unavailable.text}</p>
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
  if (plates.error) return <p role="alert" className={noticeClass("danger")}>Não foi possível carregar as placas. Tente novamente.</p>;
  if (plates.data.length === 0) return (
    <EmptyState icon="plate" title="Nenhuma placa NFC cadastrada">
      As placas são cadastradas pela equipe ADSCOM. Quando houver placas vinculadas à sua empresa, elas aparecerão aqui.
    </EmptyState>
  );
  const configurations = await loadCurrentConfigurations(supabase, organizationId,
    plates.data.flatMap(plate => plate.current_configuration_id ? [plate.current_configuration_id] : []));
  return (
    <>
      <p className="max-w-2xl text-aux text-graphite-600">Placas cadastradas pela ADSCOM para esta empresa. Abra uma placa para ver o destino publicado e revisar um novo destino. A ativação é feita pela equipe ADSCOM.</p>
      <ul className="mt-6 overflow-hidden rounded-card border border-graphite-200 bg-white">
        {plates.data.map(plate => {
          const location = locations.error ? undefined : locations.data.find(item => item.id === plate.location_id);
          const configuration = plate.current_configuration_id ? configurations?.get(plate.current_configuration_id) : undefined;
          return <li key={plate.id} className="grid gap-x-6 gap-y-3 border-b border-graphite-100 px-5 py-5 last:border-b-0 sm:px-6 lg:grid-cols-[minmax(0,15rem)_7rem_minmax(0,1fr)_auto] lg:items-center">
            <div className="min-w-0">
              <p className="font-code text-[0.6875rem] tracking-[0.12em] text-graphite-600 uppercase">Código público</p>
              <p className="mt-0.5 font-code text-aux font-medium break-all text-ink" data-testid="plate-code">{plate.public_code}</p>
            </div>
            <div><Badge tone={plateStatusTone(plate.status)}><span className="sr-only">Estado: </span>{plateStatusLabel(plate.status)}</Badge></div>
            <div className="min-w-0 text-aux text-graphite-600">
              <p className="break-words">{plate.location_id === null ? "Sem unidade" : `Unidade — ${location?.name ?? "unidade indisponível"}`}</p>
              <p className={`mt-0.5 text-ink ${configuration?.mode === "MENU" ? "break-words" : "break-all"}`} data-testid="plate-destination">
                {plate.current_configuration_id === null ? "Nenhum destino publicado"
                  : !configuration ? "Destino indisponível no momento"
                  : configuration.mode === "DIRECT" ? `Destino — ${configuration.destinationUrl}` : describeConfiguration(configuration)}
              </p>
            </div>
            <Link href={`/app/nfc/${plate.id}`} prefetch={false} className={buttonClass({ variant: "secondary", className: "justify-self-start lg:justify-self-end" })}>
              Ver configuração<span className="sr-only"> da placa {plate.public_code}</span><Icon name="arrowRight" className="size-4" />
            </Link>
          </li>;
        })}
      </ul>
    </>
  );
}
