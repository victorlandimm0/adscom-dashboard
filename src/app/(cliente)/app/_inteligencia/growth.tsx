import { buttonClass } from "@/components/ui/button";
import { Delta, InlineBar, Meter } from "@/components/ui/charts";
import { Icon } from "@/components/ui/icons";
import type { DemoDataset } from "@/lib/reviews/demo-data";
import { daysBetween } from "@/lib/reviews/demo-data";
import { formatDate, formatInt, formatPercent, formatRating, formatRatingPrecise, formatSignedPercent, plural } from "@/lib/reviews/format";
import {
  compare, goalProgress, periodLabels, periodRange, plateSummary, ratingSum, unitSummary, type GoalProgress, type PeriodKey,
} from "@/lib/reviews/insights";
import { SectionHeading, SourceNote } from "./parts";

function goalCopy(progress: GoalProgress, data: DemoDataset, volume: GoalProgress | undefined) {
  const { goal } = progress;
  if (goal.kind === "rating") {
    const count = data.reviews.length;
    const sum = ratingSum(data.reviews);
    const ifVolume = volume?.remaining ? (sum + 5 * volume.remaining) / (count + volume.remaining) : null;
    return {
      title: `Nota ${formatRating(goal.target)} no Google`,
      value: `${formatRatingPrecise(progress.current)} de ${formatRatingPrecise(goal.target)}`,
      text: progress.met ? "Meta atingida."
        : `Faltam ${plural(progress.fiveStarsNeeded ?? 0, "avaliação 5 estrelas", "avaliações 5 estrelas")} seguidas.${ifVolume !== null ? ` Se as ${formatInt(volume?.remaining ?? 0)} que faltam para a meta de volume forem todas 5 estrelas, a média chega a ${formatRatingPrecise(ifVolume)}${ifVolume < goal.target ? `, ainda abaixo de ${formatRatingPrecise(goal.target)}` : ""}.` : ""}`,
    };
  }
  if (goal.kind === "newReviews") {
    const elapsed = daysBetween(goal.start, data.referenceDate) + 1;
    return {
      title: `${formatInt(goal.target)} avaliações novas no trimestre`,
      value: `${formatInt(progress.current)} de ${formatInt(goal.target)}`,
      text: progress.met ? "Meta atingida."
        : `No ritmo atual (${formatInt(progress.current)} em ${formatInt(elapsed)} dias), o trimestre fecha com cerca de ${formatInt(progress.projected ?? 0)}. Faltam ${formatInt(progress.remaining ?? 0)}.`,
    };
  }
  return {
    title: "Todas as avaliações respondidas em até 48 horas",
    value: formatPercent(progress.current),
    text: `${formatInt(progress.within ?? 0)} de ${formatInt(progress.eligible ?? 0)} avaliações do trimestre tiveram resposta em até 48 horas.`,
  };
}

// Metas do trimestre (Visão geral).
export function GoalsSection({ data }: { data: DemoDataset }) {
  const goals = data.goals.map(goal => goalProgress(goal, data));
  const volume = goals.find(item => item.goal.kind === "newReviews");
  return (
<section id="metas" aria-labelledby="metas-titulo" className="scroll-mt-28">
        <SectionHeading id="metas-titulo" title="Metas do trimestre" tags={["simulated", "concept"]}
          description={`De ${formatDate(data.goals[0].start)} a ${formatDate(data.goals[0].end)}. Faltam ${plural(goals[0].daysLeft, "dia", "dias")}.`}
          aside={<button type="button" disabled className={buttonClass({ variant: "secondary", size: "sm" })} title="Conceito: metas personalizadas ainda não são salvas.">
            <Icon name="target" className="size-4" />Editar metas
          </button>} />
        <ul className="grid border-t border-graphite-200 lg:grid-cols-3 lg:border-t-0">
          {goals.map(progress => {
            const copy = goalCopy(progress, data, volume);
            return (
              <li key={progress.goal.id} className="border-b border-graphite-200 py-6 lg:border-b-0 lg:border-l lg:px-6 lg:py-2 lg:first:border-l-0 lg:first:pl-0">
                <p className="font-body text-aux font-semibold text-ink">{copy.title}</p>
                <p className="mt-3 flex items-baseline justify-between gap-3">
                  <span className="font-display text-h2 font-semibold text-ink tabular-nums">{copy.value}</span>
                  {progress.met && <span className="font-body text-xs font-semibold text-success-700">Atingida</span>}
                </p>
                <div className="mt-3"><Meter ratio={progress.ratio} label={`Progresso: ${copy.title}`} tone={progress.met ? "success" : "cobalt"} /></div>
                <p className="mt-3 font-body text-aux text-graphite-600">{copy.text}</p>
              </li>
            );
          })}
        </ul>
        <SourceNote>Na meta de nota, o progresso mede quanto a média andou desde o início do trimestre até o alvo.</SourceNote>
      </section>
  );
}

// Desempenho analítico das placas NFC (Relatórios).
export function PlatesSection({ data, period }: { data: DemoDataset; period: PeriodKey }) {
  const range = periodRange(data.referenceDate, period);
  const label = periodLabels[period];
  const plates = plateSummary(data, range.current);
  const plateMax = Math.max(1, ...plates.map(row => row.reviewClicks));
  const plateTotals = plates.reduce((sum, row) => ({ opens: sum.opens + row.menuOpens, clicks: sum.clicks + row.reviewClicks }), { opens: 0, clicks: 0 });
  return (
<section id="placas" aria-labelledby="placas-titulo" className="scroll-mt-28">
        <SectionHeading id="placas-titulo" title="Placas NFC" tags={["simulated"]}
          description={`Últimos ${label}. Quantas vezes o menu abriu pela placa e quantos toques foram em Avaliar no Google.`}
          />
        <ul className="border-t border-graphite-200 sm:hidden">
          {plates.map(row => (
            <li key={row.plate.id} className="border-b border-graphite-200 py-4 font-body">
              <p className="text-aux font-semibold text-ink">{row.plate.label}</p>
              <p className="text-xs text-graphite-600">{row.unitName}{row.daysActive < range.days && `, ativa há ${plural(row.daysActive, "dia", "dias")}`}</p>
              <dl className="mt-3 grid grid-cols-3 gap-3 text-xs text-graphite-600">
                <div><dt>Aberturas</dt><dd className="mt-0.5 font-display text-aux font-semibold text-ink tabular-nums">{formatInt(row.menuOpens)}</dd></div>
                <div><dt>Cliques</dt><dd className="mt-0.5 font-display text-aux font-semibold text-ink tabular-nums">{formatInt(row.reviewClicks)}</dd></div>
                <div><dt>Das aberturas</dt><dd className="mt-0.5 font-display text-aux font-semibold text-ink tabular-nums">{formatPercent(row.clickShare)}</dd></div>
              </dl>
              <InlineBar ratio={row.reviewClicks / plateMax} className="mt-3" />
            </li>
          ))}
          <li className="flex justify-between py-4 font-body text-aux font-semibold text-ink tabular-nums">
            <span>Total</span><span>{formatInt(plateTotals.opens)} aberturas, {formatInt(plateTotals.clicks)} cliques</span>
          </li>
        </ul>
        <div className="hidden sm:block">
          <table className="w-full border-collapse text-left font-body">
            <thead>
              <tr className="border-b border-graphite-200 text-xs text-graphite-600">
                <th scope="col" className="py-2 pr-3 font-semibold">Placa</th>
                <th scope="col" className="py-2 pr-3 text-right font-semibold">Aberturas do menu</th>
                <th scope="col" className="w-[34%] py-2 pr-3 font-semibold">Cliques em Avaliar no Google</th>
                <th scope="col" className="py-2 text-right font-semibold">Das aberturas</th>
              </tr>
            </thead>
            <tbody>
              {plates.map(row => (
                <tr key={row.plate.id} className="border-b border-graphite-200">
                  <th scope="row" className="py-3.5 pr-3">
                    <span className="block text-aux font-semibold text-ink">{row.plate.label}</span>
                    <span className="block text-xs text-graphite-600">{row.unitName}{row.daysActive < range.days && `, ativa há ${plural(row.daysActive, "dia", "dias")}`}</span>
                  </th>
                  <td className="py-3.5 pr-3 text-right font-display text-aux font-semibold text-ink tabular-nums">{formatInt(row.menuOpens)}</td>
                  <td className="py-3.5 pr-3 tabular-nums">
                    <span className="text-aux font-semibold text-ink">{formatInt(row.reviewClicks)}</span>
                    <InlineBar ratio={row.reviewClicks / plateMax} className="mt-1.5" />
                  </td>
                  <td className="py-3.5 text-right text-aux text-graphite-700 tabular-nums">{formatPercent(row.clickShare)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="text-aux">
                <th scope="row" className="py-3.5 pr-3 font-semibold text-ink">Total</th>
                <td className="py-3.5 pr-3 text-right font-display font-semibold text-ink tabular-nums">{formatInt(plateTotals.opens)}</td>
                <td className="py-3.5 pr-3 font-semibold text-ink tabular-nums">{formatInt(plateTotals.clicks)}</td>
                <td className="py-3.5 text-right text-graphite-700 tabular-nums">{formatPercent(plateTotals.opens === 0 ? null : plateTotals.clicks / plateTotals.opens)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <SourceNote>Um clique em Avaliar no Google abre a página de avaliação, mas não garante avaliação publicada. A contagem de toques nas placas ainda não existe no produto; estes números são simulação.</SourceNote>
      </section>
  );
}

// Unidades lado a lado (Relatórios).
export function UnitsSection({ data, period }: { data: DemoDataset; period: PeriodKey }) {
  const range = periodRange(data.referenceDate, period);
  const label = periodLabels[period];
  const units = unitSummary(data, range);
  return (
<section id="unidades" aria-labelledby="unidades-titulo" className="scroll-mt-28">
        <SectionHeading id="unidades-titulo" title="Unidades lado a lado" tags={["simulated"]}
          description={`Nota e avaliações acumuladas; novas avaliações, visualizações e cliques nos últimos ${label}.`} />
        <ul className="border-t border-graphite-200 md:hidden">
          {units.map(row => {
            const fresh = compare(row.newInRange, row.previousInRange);
            return (
              <li key={row.unit.id} className="border-b border-graphite-200 py-4 font-body">
                <p className="flex items-baseline justify-between text-aux font-semibold text-ink">{row.unit.name}<span className="font-display tabular-nums">Nota {formatRating(row.average)}</span></p>
                <dl className="mt-3 grid grid-cols-3 gap-x-3 gap-y-3 text-xs text-graphite-600">
                  <div><dt>Avaliações</dt><dd className="mt-0.5 text-aux font-semibold text-ink tabular-nums">{formatInt(row.total)}</dd></div>
                  <div><dt>Novas</dt><dd className="mt-0.5 flex items-baseline gap-1.5 text-aux font-semibold text-ink tabular-nums">{formatInt(row.newInRange)}<Delta value={fresh.delta} label={formatSignedPercent(fresh.deltaPct)} /></dd></div>
                  <div><dt>Sem resposta</dt><dd className="mt-0.5 text-aux font-semibold text-ink tabular-nums">{formatInt(row.pending)}</dd></div>
                  <div><dt>Visualizações</dt><dd className="mt-0.5 text-aux font-semibold text-ink tabular-nums">{formatInt(row.views)}</dd></div>
                  <div className="col-span-2"><dt>Cliques no botão</dt><dd className="mt-0.5 text-aux font-semibold text-ink tabular-nums">{formatInt(row.reviewClicks)}</dd></div>
                </dl>
              </li>
            );
          })}
        </ul>
        <div className="hidden md:block">
          <table className="w-full border-collapse text-left font-body">
            <thead>
              <tr className="border-b border-graphite-200 text-xs text-graphite-600">
                <th scope="col" className="py-2 pr-3 font-semibold">Unidade</th>
                <th scope="col" className="py-2 pr-3 text-right font-semibold">Nota</th>
                <th scope="col" className="py-2 pr-3 text-right font-semibold">Avaliações</th>
                <th scope="col" className="py-2 pr-3 text-right font-semibold">Novas</th>
                <th scope="col" className="py-2 pr-3 text-right font-semibold">Sem resposta</th>
                <th scope="col" className="py-2 pr-3 text-right font-semibold">Visualizações</th>
                <th scope="col" className="py-2 text-right font-semibold">Cliques no botão</th>
              </tr>
            </thead>
            <tbody>
              {units.map(row => {
                const fresh = compare(row.newInRange, row.previousInRange);
                return (
                  <tr key={row.unit.id} className="border-b border-graphite-200 text-aux tabular-nums">
                    <th scope="row" className="py-3.5 pr-3 font-semibold text-ink">{row.unit.name}</th>
                    <td className="py-3.5 pr-3 text-right font-display font-semibold text-ink">{formatRating(row.average)}</td>
                    <td className="py-3.5 pr-3 text-right text-graphite-700">{formatInt(row.total)}</td>
                    <td className="py-3.5 pr-3 text-right">
                      <span className="font-semibold text-ink">{formatInt(row.newInRange)}</span>
                      <Delta value={fresh.delta} label={formatSignedPercent(fresh.deltaPct)} className="ml-2" />
                    </td>
                    <td className="py-3.5 pr-3 text-right text-graphite-700">{formatInt(row.pending)}</td>
                    <td className="py-3.5 pr-3 text-right text-graphite-700">{formatInt(row.views)}</td>
                    <td className="py-3.5 text-right text-graphite-700">{formatInt(row.reviewClicks)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
  );
}
