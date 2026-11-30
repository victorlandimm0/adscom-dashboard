import type { ReactNode } from "react";
import { PageHeader } from "@/components/ui/layout";
import { DataTag, SimulationBanner } from "@/components/ui/simulation";
import { createDemoDataset, type DemoDataset } from "@/lib/reviews/demo-data";
import { isPeriodKey, type PeriodKey } from "@/lib/reviews/insights";
import { DisconnectedState, EmptyConnectedState, ErrorState, isViewState, LoadingState, StatePreview, type ViewState } from "./states";
import { SpaceTabs } from "../space-tabs";

// Chave ÚNICA do modo da inteligência local. Nesta etapa local (aprovada em 26/11/2026) as páginas abrem na
// demonstração com dados simulados; em produção, sem Perfil da Empresa conectado, deve passar a "desconectado".
export const DEFAULT_VIEW_STATE: ViewState = "demonstracao";

export type SearchParams = Record<string, string | string[] | undefined>;

export function readIntelligenceParams(raw: SearchParams) {
  const params = Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, typeof value === "string" ? value : undefined]));
  const state: ViewState = isViewState(params.estado) ? params.estado : DEFAULT_VIEW_STATE;
  const period: PeriodKey = isPeriodKey(params.periodo) ? params.periodo : "30d";
  return { params, state, period };
}

// Moldura comum de Avaliações, Presença e Relatórios (a Visão geral usa as peças, com os seus avisos próprios).
// compact: faixa de simulação em uma linha e "Pré-visualizar estado" no rodapé (ferramenta de teste, não ação principal).
export function IntelligenceFrame({ title, description, path, state, empty, banner, compact = false, children }: {
  title: string; description: string; path: string; state: ViewState; banner?: ReactNode; compact?: boolean;
  empty: { title: string; text: ReactNode; action?: ReactNode };
  children: (data: DemoDataset) => ReactNode;
}) {
  const data = createDemoDataset();
  return (
    <section aria-labelledby="page-title">
      <PageHeader title={title} description={description} actions={compact ? undefined : <StatePreview path={path} current={state} />} />
      {/* Pasta visual (Ecossistema): abas do espaço Inteligência logo abaixo do cabeçalho. */}
      <SpaceTabs space="intelligence" current={path} />
      {state === "demonstracao" && (
        <>
          {compact ? (
            <p role="note" className="-mt-6 flex items-center gap-2 font-body text-xs text-graphite-600">
              <DataTag kind="simulated" />{banner}
            </p>
          ) : (
            <SimulationBanner>
              {banner ?? <>Demonstração com dados simulados de um estabelecimento fictício ({data.businessName}, duas unidades). Nenhuma conta Google está conectada e nenhum número vem do Google.</>}
            </SimulationBanner>
          )}
          <div className="mt-8">{children(data)}</div>
        </>
      )}
      {state === "desconectado" && <DisconnectedState path={path} />}
      {state === "carregando" && <LoadingState />}
      {state === "vazio" && <EmptyConnectedState title={empty.title} action={empty.action}>{empty.text}</EmptyConnectedState>}
      {state === "erro" && <ErrorState path={path} />}
      {compact && (
        <div className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-graphite-200 pt-6">
          <p className="font-body text-xs text-graphite-600">Ferramenta de demonstração: veja como a página fica em outros estados.</p>
          <StatePreview path={path} current={state} />
        </div>
      )}
    </section>
  );
}
