import Link from "next/link";
import { cx, focusRing } from "@/components/ui/cx";
import { Delta, InlineBar } from "@/components/ui/charts";
import { Icon } from "@/components/ui/icons";
import type { DemoDataset } from "@/lib/reviews/demo-data";
import { formatInt, formatMonth, formatPercent, formatSignedPercent } from "@/lib/reviews/format";
import { compare, keywordRows, periodLabels, periodRange, performanceBuckets, sumPerformance, type PeriodKey } from "@/lib/reviews/insights";
import { ViewsTrend } from "./interactive-charts";
import { PeriodControl, SectionHeading, SourceNote } from "./parts";

const perThousand = (value: number, views: number) => (views === 0 ? "—" : (value / views * 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 }));

// Presença: visibilidade, ações e termos (os concorrentes vêm em competition.tsx).
export function PresenceVisibility({ data, period }: { data: DemoDataset; period: PeriodKey }) {
  const range = periodRange(data.referenceDate, period);
  const now = sumPerformance(data.performance, range.current);
  const before = sumPerformance(data.performance, range.previous);
  const label = periodLabels[period];
  const mapsShare = now.views === 0 ? 0 : now.mapsViews / now.views;
  const split = [
    { key: "maps", label: "Google Maps", icon: "map" as const, now: now.mapsViews, before: before.mapsViews, share: mapsShare, bar: "bg-cobalt-500" },
    { key: "search", label: "Pesquisa Google", icon: "search" as const, now: now.searchViews, before: before.searchViews, share: 1 - mapsShare, bar: "bg-ink" },
  ];
  const actions = [
    { label: "Pedidos de rota", icon: "route" as const, now: now.directions, before: before.directions },
    { label: "Ligações", icon: "phone" as const, now: now.calls, before: before.calls },
    { label: "Cliques no site", icon: "globe" as const, now: now.websiteClicks, before: before.websiteClicks },
  ];
  const keywords = keywordRows(data);
  const keywordMax = Math.max(...keywords.map(row => row.count ?? 0));
  const viewsDelta = compare(now.views, before.views);

  return (
    <div className="grid gap-16 [&>*]:min-w-0">
      <section id="visibilidade" aria-labelledby="visualizacoes-titulo" className="scroll-mt-28">
        <SectionHeading id="visualizacoes-titulo" title="Onde o perfil apareceu" tags={["simulated", "contract"]}
          description={`Comparação entre os últimos ${label} e os ${label} anteriores.`}
          aside={<PeriodControl path="/app/presenca" period={period} />} />
        <p className="max-w-[40ch] font-display text-[1.375rem] leading-snug font-semibold text-ink sm:text-h2">
          O perfil apareceu {formatInt(now.views)} vezes: {formatPercent(mapsShare)} no Google Maps e {formatPercent(1 - mapsShare)} na Pesquisa.
        </p>
        <p className="mt-2 font-body text-aux text-graphite-600">
          {viewsDelta.deltaPct === null ? "Sem base no período anterior." : `${formatSignedPercent(viewsDelta.deltaPct)} em relação aos ${label} anteriores (${formatInt(before.views)}).`}
        </p>
        <div aria-hidden="true" className="mt-6 flex h-3 gap-0.5 overflow-hidden rounded-full">
          {split.map(item => <span key={item.key} className={`${item.bar} h-full first:rounded-l-full last:rounded-r-full`} style={{ width: `${item.share * 100}%` }} />)}
        </div>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          {split.map(item => {
            const delta = compare(item.now, item.before);
            return (
              <div key={item.key} className="flex items-start gap-3">
                <span aria-hidden="true" className={`mt-1.5 size-2.5 shrink-0 rounded-full ${item.bar}`} />
                <div>
                  <dt className="font-body text-xs font-semibold text-graphite-600">{item.label}</dt>
                  <dd className="mt-1 flex items-baseline gap-3">
                    <span className="font-display text-h3 font-semibold text-ink tabular-nums">{formatInt(item.now)}</span>
                    <Delta value={delta.delta} label={formatSignedPercent(delta.deltaPct)} />
                  </dd>
                </div>
              </div>
            );
          })}
        </dl>
        <div className="mt-10 rounded-card border border-graphite-200 bg-white px-4 pt-8 pb-5 sm:px-6">
          <p className="mb-4 font-body text-aux font-semibold text-ink">Visualizações por semana, últimas 12 semanas</p>
          <ViewsTrend points={performanceBuckets(data.performance, data.referenceDate, "week", 12)} />
        </div>
      </section>

      <div className="grid gap-14 lg:grid-cols-2 lg:gap-12 [&>*]:min-w-0">
        <section id="acoes" aria-labelledby="acoes-titulo" className="scroll-mt-28">
          <SectionHeading id="acoes-titulo" title="O que fizeram depois de ver" tags={["simulated", "contract"]}
            description="Ações tomadas direto no perfil. A coluna por mil visualizações compara períodos com volumes diferentes."
            aside={<Link href="/app/relatorios#unidades" prefetch={false} className={cx(focusRing, "inline-flex min-h-11 items-center rounded-md font-body text-aux font-semibold whitespace-nowrap text-cobalt-500 hover:text-cobalt-700")}>Por unidade em Relatórios</Link>} />
          {/* Pasta visual: em 320 px a tabela rola dentro do próprio bloco, sem alargar a página. */}
          <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left font-body">
            <thead>
              <tr className="border-b border-graphite-200 text-xs text-graphite-600">
                <th scope="col" className="py-2 pr-3 font-semibold">Ação</th>
                <th scope="col" className="py-2 pr-3 text-right font-semibold">Últimos {label}</th>
                <th scope="col" className="py-2 pr-3 text-right font-semibold">Variação</th>
                <th scope="col" className="py-2 text-right font-semibold">Por mil visualizações</th>
              </tr>
            </thead>
            <tbody>
              {actions.map(item => {
                const delta = compare(item.now, item.before);
                return (
                  <tr key={item.label} className="border-b border-graphite-200">
                    <th scope="row" className="py-3.5 pr-3 text-aux font-medium text-graphite-700">
                      <span className="flex items-center gap-2.5"><Icon name={item.icon} className="size-[1.0625rem] text-graphite-500" />{item.label}</span>
                    </th>
                    <td className="py-3.5 pr-3 text-right font-display text-aux font-semibold text-ink tabular-nums">{formatInt(item.now)}</td>
                    <td className="py-3.5 pr-3 text-right"><Delta value={delta.delta} label={formatSignedPercent(delta.deltaPct)} /></td>
                    <td className="py-3.5 text-right text-aux text-graphite-700 tabular-nums">{perThousand(item.now, now.views)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>

        </section>

        <section id="termos" aria-labelledby="termos-titulo" className="scroll-mt-28">
          <SectionHeading id="termos-titulo" title={`Termos de pesquisa em ${formatMonth(data.keywordMonths.current, true)}`} tags={["simulated", "contract"]}
            description={`O que as pessoas buscaram quando seu perfil apareceu. Variação contra ${formatMonth(data.keywordMonths.previous, true)}; o Google só fecha estes números mês a mês.`} />
          <ol className="border-t border-graphite-200">
            {keywords.map(row => (
              <li key={row.term} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5 border-b border-graphite-200 py-3">
                <span className="min-w-0 font-body text-aux font-medium break-words text-ink">{row.term}</span>
                <span className="flex items-baseline justify-end gap-3 tabular-nums">
                  <span className="font-display text-aux font-semibold text-ink">{row.count === null ? `menos de ${data.keywordThreshold}` : formatInt(row.count)}</span>
                  {row.count !== null && (row.previous === null
                    ? <span className="w-14 text-right font-body text-xs font-semibold text-graphite-600">novo</span>
                    : <Delta value={row.count - row.previous} label={formatSignedPercent(row.deltaPct)} className="w-14 justify-end" />)}
                  {row.count === null && <span className="w-14" />}
                </span>
                <InlineBar ratio={(row.count ?? 0) / keywordMax} className="col-span-2" />
              </li>
            ))}
          </ol>
          <SourceNote>O Google não informa volumes abaixo de {data.keywordThreshold} buscas por mês. “Novo” indica um termo que estava abaixo desse limite no mês anterior.</SourceNote>
        </section>
      </div>

    </div>
  );
}
