import Link from "next/link";
import { getOrganizationContext } from "@/lib/organizations/context";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon, type IconName } from "@/components/ui/icons";
import { PageHeader } from "@/components/ui/layout";
import { SimulationBanner } from "@/components/ui/simulation";
import { noticeClass } from "@/components/ui/status";
import { createDemoDataset } from "@/lib/reviews/demo-data";
import { readIntelligenceParams, type SearchParams } from "./_inteligencia/frame";
import { OverviewIntelligence } from "./_inteligencia/overview";
import { DisconnectedState, EmptyConnectedState, ErrorState, LoadingState, StatePreview } from "./_inteligencia/states";

// Módulos REAIS, com dados do banco (sempre visíveis, em qualquer estado da inteligência simulada).
const available: { href: string; title: string; text: string; icon: IconName }[] = [
  { href: "/app/nfc", title: "Placas NFC", text: "Consulte as placas da empresa, o destino publicado de cada uma e revise novos destinos.", icon: "plate" },
  { href: "/app/nfc/menus", title: "Menu Digital", text: "Reúna os links do estabelecimento em uma página aberta pela placa NFC ou pelo QR Code.", icon: "menu" },
];

export default async function AppPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  await getOrganizationContext();
  const raw = await searchParams;
  const { params, state, period } = readIntelligenceParams(raw);
  const data = createDemoDataset();
  return (
    <>
      {params.logout === "failed" && <p role="alert" className={noticeClass("danger", "mb-8")}>Não foi possível sair. Tente novamente.</p>}
      {params.selection === "failed" && <p role="alert" className={noticeClass("danger", "mb-8")}>Não foi possível selecionar a empresa. Escolha uma empresa disponível e tente novamente.</p>}
      <section aria-labelledby="page-title">
        <PageHeader title="Visão geral" actions={<StatePreview path="/app" current={state} />}
          description="O resumo do seu negócio no Google: o que mudou, o que fazer agora e como estão as metas." />

        {state === "demonstracao" && (
          <>
            <SimulationBanner>
              Demonstração com dados simulados de um estabelecimento fictício ({data.businessName}, duas unidades). Nenhuma conta Google está conectada e nenhum número desta página vem do Google. Placas NFC e Menu Digital, abaixo, usam os dados reais da sua empresa.
            </SimulationBanner>
            <div className="mt-10"><OverviewIntelligence data={data} period={period} /></div>
          </>
        )}
        {state === "desconectado" && <DisconnectedState path="/app" />}
        {state === "carregando" && <LoadingState />}
        {state === "vazio" && (
          <EmptyConnectedState title="Ainda não há dados do Google">
            <p>A conexão está ativa (simulada), mas o perfil ainda não tem avaliações nem visualizações. Os primeiros números costumam aparecer em alguns dias.</p>
          </EmptyConnectedState>
        )}
        {state === "erro" && <ErrorState path="/app" />}

        <h2 className="mt-16 font-display text-h3 font-semibold">Disponível agora</h2>
        <p className="mt-1 text-aux text-graphite-600">Módulos com os dados reais da sua empresa.</p>
        <ul className="mt-4 border-t border-graphite-200">
          {available.map(item => (
            <li key={item.href} className="border-b border-graphite-200">
              <Link href={item.href} prefetch={false}
                className={cx(focusRing, "group flex items-center gap-5 rounded-md py-6 transition-colors duration-150 sm:px-2 hover:bg-white")}>
                <span className="flex size-11 shrink-0 items-center justify-center rounded-card bg-ink text-paper"><Icon name={item.icon} className="size-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-[1.0625rem] font-semibold">{item.title}</span>
                  <span className="mt-1 block text-aux text-graphite-600">{item.text}</span>
                </span>
                <Icon name="arrowRight" className="size-5 text-graphite-500 transition-transform duration-150 group-hover:translate-x-1 group-hover:text-cobalt-500" />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
