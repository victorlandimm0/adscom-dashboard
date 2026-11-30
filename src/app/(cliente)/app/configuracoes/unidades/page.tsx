import { ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/layout";
import { Icon } from "@/components/ui/icons";
import { summarizeUnits } from "@/lib/dashboard/settings";
import { getOrganizationContext } from "@/lib/organizations/context";
import { createClient } from "@/lib/supabase/server";
import { formatDate, plural, SettingsFrame, Unavailable } from "../settings-frame";

// Configurações > Unidades (Etapa 2): unidades da empresa atual com as placas de cada uma. Só leitura, sob RLS.
export default async function UnitsSettingsPage() {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  const { currentOrganization } = await getOrganizationContext();
  if (!currentOrganization) return <SettingsFrame current="unidades" hasOrganization={false}>{null}</SettingsFrame>;

  const supabase = await createClient();
  const [locations, plates] = await Promise.all([
    supabase.from("locations").select("id, name, created_at").eq("organization_id", currentOrganization.id),
    supabase.from("nfc_plates").select("location_id, status").eq("organization_id", currentOrganization.id),
  ]);
  if (locations.error || plates.error) return <SettingsFrame current="unidades" hasOrganization><Unavailable what="as unidades" /></SettingsFrame>;
  const { units, unassigned } = summarizeUnits(locations.data, plates.data);

  return (
    <SettingsFrame current="unidades" hasOrganization>
      {units.length === 0 ? (
        <EmptyState icon="building" title="Nenhuma unidade cadastrada"
          action={<ButtonLink href="/app/nfc" variant="secondary"><Icon name="nfc" className="size-4" />Ver placas</ButtonLink>}>
          <p>As unidades são os endereços da empresa e são cadastradas pela equipe ADSCOM. Cada placa NFC pode ficar ligada a uma delas.</p>
        </EmptyState>
      ) : (
        <section aria-labelledby="unidades-titulo">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <h2 id="unidades-titulo" className="font-display text-h3 font-semibold text-ink">{plural(units.length, "unidade", "unidades")}</h2>
            {unassigned > 0 && <p className="font-body text-aux text-graphite-600">{plural(unassigned, "placa sem unidade", "placas sem unidade")}</p>}
          </div>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {units.map(unit => (
              <li key={unit.id} className="flex flex-col rounded-card border border-graphite-200 bg-white p-5">
                <span aria-hidden="true" className="flex size-10 items-center justify-center rounded-full bg-graphite-100 text-ink"><Icon name="presence" className="size-5" /></span>
                <h3 className="mt-5 font-display text-body font-semibold break-words text-ink">{unit.name}</h3>
                <p className="mt-1 font-body text-xs text-graphite-600">Cadastrada em {formatDate(unit.createdAt)}</p>
                <p className="mt-5 flex items-center gap-2 border-t border-graphite-100 pt-4 font-body text-aux text-graphite-700">
                  {unit.active > 0 && <span aria-hidden="true" className="size-2 rounded-full bg-lime ring-2 ring-ink" />}
                  {unit.plates === 0 ? <span>Nenhuma placa ligada</span>
                    : <span><span className="font-semibold text-ink tabular-nums">{plural(unit.plates, "placa", "placas")}</span>, {plural(unit.active, "ativa", "ativas")}</span>}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </SettingsFrame>
  );
}
