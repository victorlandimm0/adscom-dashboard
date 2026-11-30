import type { ReactNode } from "react";
import Link from "next/link";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon, type IconName } from "@/components/ui/icons";
import { Badge } from "@/components/ui/status";
import { summarizeUnits } from "@/lib/dashboard/settings";
import { getOrganizationContext } from "@/lib/organizations/context";
import { createClient } from "@/lib/supabase/server";
import { Fact, formatDate, plural, SettingsFrame, Unavailable } from "./settings-frame";

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() ?? "").join("") || "?";

// Configurações > Empresa (Etapa 2): ficha da empresa atual e os produtos do ecossistema. Só leitura, sob RLS.
export default async function SettingsPage() {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  const { currentOrganization, isAdmin } = await getOrganizationContext();
  if (!currentOrganization) return <SettingsFrame current="empresa" hasOrganization={false}>{null}</SettingsFrame>;

  const supabase = await createClient();
  const [organization, locations, plates] = await Promise.all([
    supabase.from("organizations").select("created_at").eq("id", currentOrganization.id).maybeSingle(),
    supabase.from("locations").select("id, name, created_at").eq("organization_id", currentOrganization.id),
    supabase.from("nfc_plates").select("location_id, status").eq("organization_id", currentOrganization.id),
  ]);
  const summary = !locations.error && !plates.error ? summarizeUnits(locations.data, plates.data) : null;

  // Lima só no que está no ar: NFC com ao menos uma placa ativa.
  const products: { icon: IconName; name: string; text: string; state: ReactNode; href: string }[] = [
    { icon: "nfc", name: "ADSCOM NFC", href: "/app/nfc",
      text: !summary ? "Contagem indisponível" : summary.totalPlates === 0 ? "Nenhuma placa cadastrada" : `${plural(summary.totalPlates, "placa", "placas")}, ${plural(summary.activePlates, "ativa", "ativas")}`,
      state: summary && summary.activePlates > 0 ? <Badge tone="live">No ar</Badge> : <Badge tone="neutral">Sem placa ativa</Badge> },
    { icon: "agent", name: "ADSCOM Agent", href: "/app/agent", text: "Atendimento com IA no WhatsApp", state: <Badge tone="neutral" dot={false}>Em breve</Badge> },
    { icon: "solutions", name: "ADSCOM Solutions", href: "/app/solutions", text: "Softwares por segmento", state: <Badge tone="neutral" dot={false}>Em breve</Badge> },
  ];

  return (
    <SettingsFrame current="empresa" hasOrganization>
      <div className="grid gap-12 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-16 [&>*]:min-w-0">
        <section aria-labelledby="empresa-titulo">
          <div className="flex items-center gap-5">
            <span aria-hidden="true" className="flex size-16 shrink-0 items-center justify-center rounded-card bg-ink font-display text-xl font-bold tracking-tight text-paper sm:size-20 sm:text-2xl">{initials(currentOrganization.name)}</span>
            <div className="min-w-0">
              <p className="font-body text-xs font-semibold text-graphite-600">Empresa atual</p>
              <h2 id="empresa-titulo" className="mt-1 font-display text-h2 font-bold break-words text-ink">{currentOrganization.name}</h2>
            </div>
          </div>
          <dl className="mt-8 divide-y divide-graphite-200 border-y border-graphite-200">
            <Fact label="Cadastrada em">{organization.data ? formatDate(organization.data.created_at) : "Indisponível"}</Fact>
            <Fact label="Unidades">{summary ? summary.units.length.toLocaleString("pt-BR") : "Indisponível"}</Fact>
            <Fact label="Placas NFC">{summary ? summary.totalPlates.toLocaleString("pt-BR") : "Indisponível"}</Fact>
            <Fact label="Seu acesso">{isAdmin ? "Administrador ADSCOM" : "Cliente"}</Fact>
          </dl>
          {(organization.error || !summary) && <div className="mt-4"><Unavailable what="parte dos dados da empresa" /></div>}
          <p className="mt-5 max-w-md font-body text-xs leading-relaxed text-graphite-600">O nome e as unidades são cadastrados pela equipe ADSCOM. Se algo estiver errado, peça a correção a ela.</p>
        </section>

        <section aria-labelledby="produtos-titulo">
          <h2 id="produtos-titulo" className="font-display text-h3 font-semibold text-ink">Produtos ADSCOM</h2>
          <ul className="mt-4 space-y-3">
            {products.map(product => (
              <li key={product.name}>
                <Link href={product.href} prefetch={false}
                  className={cx(focusRing, "group flex items-center gap-4 rounded-card border border-graphite-200 bg-white p-4 transition-[border-color,box-shadow,transform] duration-200 ease-out-soft hover:-translate-y-px hover:border-graphite-300 hover:shadow-card active:translate-y-0")}>
                  <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-graphite-100 text-ink transition-colors duration-200 group-hover:bg-ink group-hover:text-paper">
                    <Icon name={product.icon} className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-body text-body font-semibold text-ink">{product.name}</span>
                    <span className="block truncate font-body text-aux text-graphite-600">{product.text}</span>
                  </span>
                  <span className="hidden sm:inline-flex">{product.state}</span>
                  <Icon name="arrowRight" aria-hidden="true" className="size-4 shrink-0 text-graphite-500 transition-transform duration-200 ease-out-soft group-hover:translate-x-0.5 group-hover:text-ink" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </SettingsFrame>
  );
}
