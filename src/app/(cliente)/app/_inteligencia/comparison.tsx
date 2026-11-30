import { Delta } from "@/components/ui/charts";
import type { DemoDataset } from "@/lib/reviews/demo-data";
import { formatDate, formatInt, formatPercent, formatRating, formatSignedRating, round1 } from "@/lib/reviews/format";
import {
  averageUntil, compare, periodLabels, periodRange, plateSummary, replyWithin48h, reviewsBetween, sumPerformance, type PeriodKey,
} from "@/lib/reviews/insights";
import { formatSignedPercent } from "@/lib/reviews/format";
import { PeriodControl, SectionHeading } from "./parts";

interface Row { group: string; label: string; now: string; before: string; delta: number; deltaLabel: string | null }

// Todos os indicadores, período atual contra o anterior de mesma duração (mesmas funções das outras páginas).
export function PeriodComparison({ data, period }: { data: DemoDataset; period: PeriodKey }) {
  const range = periodRange(data.referenceDate, period);
  const label = periodLabels[period];
  const now = sumPerformance(data.performance, range.current);
  const before = sumPerformance(data.performance, range.previous);
  const reviewsNow = reviewsBetween(data.reviews, range.current).length;
  const reviewsBefore = reviewsBetween(data.reviews, range.previous).length;
  const ratingNow = averageUntil(data.reviews, range.current.end);
  const ratingBefore = averageUntil(data.reviews, range.previous.end);
  const replyNow = replyWithin48h(data.reviews, range.current, data.referenceDate);
  const replyBefore = replyWithin48h(data.reviews, range.previous, data.referenceDate);
  const platesNow = plateSummary(data, range.current);
  const platesBefore = plateSummary(data, range.previous);
  const sum = (rows: typeof platesNow, key: "menuOpens" | "reviewClicks") => rows.reduce((total, row) => total + row[key], 0);

  const count = (group: string, text: string, current: number, previous: number): Row => {
    const delta = compare(current, previous);
    return { group, label: text, now: formatInt(current), before: formatInt(previous), delta: delta.delta, deltaLabel: formatSignedPercent(delta.deltaPct) };
  };
  const ratingDelta = ratingNow !== null && ratingBefore !== null ? round1(ratingNow) - round1(ratingBefore) : 0;
  const replyDelta = replyNow.rate !== null && replyBefore.rate !== null ? Math.round(replyNow.rate * 100) - Math.round(replyBefore.rate * 100) : 0;
  const rows: Row[] = [
    count("Avaliações", "Avaliações novas", reviewsNow, reviewsBefore),
    { group: "Avaliações", label: "Nota no fim do período", now: formatRating(ratingNow), before: formatRating(ratingBefore), delta: ratingDelta, deltaLabel: formatSignedRating(ratingDelta) },
    { group: "Avaliações", label: "Respondidas em até 48 h", now: formatPercent(replyNow.rate), before: formatPercent(replyBefore.rate), delta: replyDelta,
      deltaLabel: replyNow.rate === null || replyBefore.rate === null ? null : `${replyDelta > 0 ? "+" : replyDelta < 0 ? "−" : ""}${Math.abs(replyDelta)} p.p.` },
    count("Presença", "Visualizações no Google Maps", now.mapsViews, before.mapsViews),
    count("Presença", "Visualizações na Pesquisa", now.searchViews, before.searchViews),
    count("Presença", "Pedidos de rota", now.directions, before.directions),
    count("Presença", "Ligações", now.calls, before.calls),
    count("Presença", "Cliques no site", now.websiteClicks, before.websiteClicks),
    count("Placas NFC", "Aberturas do menu", sum(platesNow, "menuOpens"), sum(platesBefore, "menuOpens")),
    count("Placas NFC", "Cliques em Avaliar no Google", sum(platesNow, "reviewClicks"), sum(platesBefore, "reviewClicks")),
  ];
  const groups = [...new Set(rows.map(row => row.group))];

  return (
    <section id="comparacao" aria-labelledby="comparacao-titulo" className="scroll-mt-28">
      <SectionHeading id="comparacao-titulo" title="Comparação entre períodos" tags={["simulated", "contract"]}
        description={`Últimos ${label} (${formatDate(range.current.start)} a ${formatDate(range.current.end)}) contra os ${label} anteriores (${formatDate(range.previous.start)} a ${formatDate(range.previous.end)}).`}
        aside={<PeriodControl path="/app/relatorios" period={period} />} />
      <div className="overflow-hidden rounded-card border border-graphite-200 bg-white">
        <table className="w-full border-collapse text-left font-body">
          <caption className="sr-only">Indicadores dos últimos {label} comparados ao período anterior</caption>
          <thead>
            <tr className="border-b border-graphite-200 text-xs text-graphite-600">
              <th scope="col" className="px-4 py-3 font-semibold sm:px-5">Indicador</th>
              <th scope="col" className="px-2 py-3 text-right font-semibold">Atual</th>
              <th scope="col" className="hidden px-2 py-3 text-right font-semibold sm:table-cell">Anterior</th>
              <th scope="col" className="px-4 py-3 text-right font-semibold sm:px-5">Variação</th>
            </tr>
          </thead>
          {groups.map(group => (
            <tbody key={group}>
              <tr className="bg-graphite-50">
                <th scope="colgroup" colSpan={4} className="px-4 pt-4 pb-2 text-xs font-semibold text-graphite-700 sm:px-5">{group}</th>
              </tr>
              {rows.filter(row => row.group === group).map(row => (
                <tr key={row.label} className="border-t border-graphite-100 text-aux tabular-nums">
                  <th scope="row" className="px-4 py-3 font-medium text-graphite-700 sm:px-5">{row.label}
                    <span className="block text-xs font-normal text-graphite-600 sm:hidden">antes: {row.before}</span>
                  </th>
                  <td className="px-2 py-3 text-right font-display font-semibold text-ink">{row.now}</td>
                  <td className="hidden px-2 py-3 text-right text-graphite-600 sm:table-cell">{row.before}</td>
                  <td className="px-4 py-3 text-right sm:px-5"><Delta value={row.delta} label={row.deltaLabel} /></td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}
