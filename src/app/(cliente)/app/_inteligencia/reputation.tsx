import type { DemoDataset } from "@/lib/reviews/demo-data";
import { addDays } from "@/lib/reviews/demo-data";
import { formatMonth } from "@/lib/reviews/format";
import {
  alignPreviousBuckets, averageUntil, paceAround, performanceBuckets, previousReviewBuckets, reviewBuckets, summarizeBuckets, unitName, type Granularity, type PeriodSummary,
} from "@/lib/reviews/insights";
import type { EvolutionOption, InstallMarker, MonthRow, PaceData } from "./reputation-evolution";
import { ReputationTrend, ViewsTrend } from "./interactive-charts";
import { SectionHeading } from "./parts";

export function plateMarkers(data: DemoDataset) {
  return data.plates.map(plate => ({
    date: plate.activatedOn,
    label: `Placa NFC “${plate.label}” ativada na ${data.units.find(unit => unit.id === plate.unitId)?.name ?? ""}`,
  }));
}

// Evolução histórica (Relatórios): reputação por semana/mês e visualizações por mês, 12 períodos cada.
export function HistorySection({ data }: { data: DemoDataset }) {
  // Só meses completos nas visualizações: um mês pela metade pareceria queda.
  const lastCompleteMonthEnd = addDays(`${data.referenceDate.slice(0, 7)}-01`, -1);
  return (
    <section id="evolucao" aria-labelledby="evolucao-titulo" className="scroll-mt-28">
      <SectionHeading id="evolucao-titulo" title="Evolução histórica" tags={["simulated", "contract"]}
        description="Doze semanas ou doze meses. A linha de cima é a nota que o perfil exibia ao fim de cada período; os marcadores mostram a ativação das placas (coincidir no tempo não prova causa)." />
      {/* Refinamento premium (27/11/2026): cartões com o mesmo cabeçalho (título, subtítulo) e a mesma altura. */}
      <div className="grid gap-5 xl:grid-cols-2 [&>*]:min-w-0">
        <article className="rounded-panel border border-graphite-200 bg-white px-4 pt-6 pb-6 shadow-card sm:px-7 sm:pt-7">
          <header className="mb-6 border-b border-graphite-100 pb-5">
            <h3 className="font-display text-h3 font-semibold text-ink">Reputação</h3>
            <p className="mt-1 font-body text-xs text-graphite-600">Nota exibida no perfil ao fim de cada período e avaliações novas.</p>
          </header>
          <ReputationTrend week={reviewBuckets(data.reviews, data.referenceDate, "week", 12)}
            month={reviewBuckets(data.reviews, data.referenceDate, "month", 12)} markers={plateMarkers(data)} />
        </article>
        <article className="rounded-panel border border-graphite-200 bg-white px-4 pt-6 pb-6 shadow-card sm:px-7 sm:pt-7">
          <header className="mb-6 border-b border-graphite-100 pb-5">
            <h3 className="font-display text-h3 font-semibold text-ink">Visualizações do perfil</h3>
            <p className="mt-1 font-body text-xs text-graphite-600">Por mês, só meses completos (até {formatMonth(lastCompleteMonthEnd, true)}): um mês pela metade pareceria queda.</p>
          </header>
          <ViewsTrend granularity="month" points={performanceBuckets(data.performance, lastCompleteMonthEnd, "month", 12)} />
        </article>
      </div>
    </section>
  );
}

const monthNames = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

// Dados da seção "Evolução da reputação" (Visão geral), todos derivados das mesmas funções puras.
export function buildEvolution(data: DemoDataset): { options: EvolutionOption[]; markers: InstallMarker[]; months: MonthRow[]; pace: PaceData | null } {
  const reference = data.referenceDate;
  const strip = ({ newReviews, newAverage, ratingStart, ratingEnd }: PeriodSummary) => ({ newReviews, newAverage, ratingStart, ratingEnd });
  const definitions: { key: string; label: string; granularity: Granularity; count: number }[] = [
    { key: "12s", label: "12 semanas", granularity: "week", count: 12 },
    { key: "6m", label: "6 meses", granularity: "month", count: 6 },
    { key: "12m", label: "12 meses", granularity: "month", count: 12 },
  ];
  const options = definitions.map(definition => {
    const current = reviewBuckets(data.reviews, reference, definition.granularity, definition.count);
    const previous = alignPreviousBuckets(data.reviews, current, previousReviewBuckets(data.reviews, current, definition.granularity));
    const lastEnd = current[current.length - 1].end;
    const monthEnd = new Date(Date.UTC(Number(lastEnd.slice(0, 4)), Number(lastEnd.slice(5, 7)), 0)).toISOString().slice(0, 10);
    return {
      key: definition.key, label: definition.label, unit: definition.granularity === "week" ? "semana" as const : "mês" as const,
      current, previous,
      summary: strip(summarizeBuckets(data.reviews, current) as PeriodSummary),
      previousSummary: strip(summarizeBuckets(data.reviews, previous) as PeriodSummary),
      partialLast: definition.granularity === "month" && lastEnd !== monthEnd,
      currentRange: { start: current[0].start, end: lastEnd },
      previousRange: { start: previous[0].start, end: previous[previous.length - 1].end },
    };
  });
  const byDate = new Map<string, { plates: string[]; unit: string }>();
  for (const plate of [...data.plates].sort((a, b) => a.activatedOn.localeCompare(b.activatedOn))) {
    const entry = byDate.get(plate.activatedOn) ?? { plates: [], unit: unitName(data.units, plate.unitId) };
    entry.plates.push(`“${plate.label}”`);
    byDate.set(plate.activatedOn, entry);
  }
  const markers = [...byDate.entries()].map(([date, entry]) => ({ date, ...entry }));
  const monthBuckets = reviewBuckets(data.reviews, reference, "month", 12);
  const months = monthBuckets.map((bucket, index) => {
    const before = index === 0 ? averageUntil(data.reviews, addDays(bucket.start, -1)) : monthBuckets[index - 1].cumulativeAverage;
    const [year, month] = bucket.start.split("-").map(Number);
    return {
      key: bucket.key, label: `${monthNames[month - 1]} ${year}`, partial: index === monthBuckets.length - 1 && options[2].partialLast,
      count: bucket.count, average: bucket.average, ratingEnd: bucket.cumulativeAverage,
      ratingDelta: before !== null && bucket.cumulativeAverage !== null ? bucket.cumulativeAverage - before : null,
      installs: markers.filter(marker => marker.date >= bucket.start && marker.date <= bucket.end).length,
    };
  });
  const first = markers[0]?.date;
  const pace = first ? paceAround(data.reviews, first, reference) : null;
  return { options, markers, months, pace: pace && { since: pace.since, beforeDays: pace.beforeDays, beforePerMonth: pace.beforePerMonth, afterPerMonth: pace.afterPerMonth, beforeAverage: pace.beforeAverage, afterAverage: pace.afterAverage } };
}
