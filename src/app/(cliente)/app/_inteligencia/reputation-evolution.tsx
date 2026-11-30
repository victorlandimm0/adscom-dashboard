"use client";

import { useId, useState, type ReactNode } from "react";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icons";
import { formatAverage, formatDay, formatInt, formatPercent, formatRating } from "@/lib/reviews/format";
import { ChartTooltip, HitColumns, rangeLabel, useColumns, XLabels } from "./interactive-charts";

// Evolução da reputação (Visão geral). Distinções mantidas na interface:
// - nota EXIBIDA pelo Google (1 casa; o cálculo do Google não é público) x MÉDIA CALCULADA aqui (2 casas, média simples);
// - período atual x período anterior com o MESMO número de dias (mês corrente incompleto comparado a dias equivalentes);
// - ATIVAÇÃO registrada da placa x instalação física (não registrada); coincidência no tempo não prova causa.

export interface EvolutionBucket { key: string; label: string; start: string; end: string; count: number; average: number | null; cumulativeAverage: number | null }
export interface EvolutionSummary { newReviews: number; newAverage: number | null; ratingStart: number | null; ratingEnd: number | null }
export interface EvolutionOption {
  key: string; label: string; unit: "semana" | "mês";
  current: EvolutionBucket[]; previous: EvolutionBucket[];
  summary: EvolutionSummary; previousSummary: EvolutionSummary; partialLast: boolean;
  currentRange: { start: string; end: string }; previousRange: { start: string; end: string };
}
export interface InstallMarker { date: string; plates: string[]; unit: string }
export interface MonthRow { key: string; label: string; partial: boolean; count: number; average: number | null; ratingEnd: number | null; ratingDelta: number | null; installs: number }
export interface PaceData { since: string; beforeDays: number; beforePerMonth: number; afterPerMonth: number; beforeAverage: number | null; afterAverage: number | null }

const one = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const signed2 = (value: number) => {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? "0,00" : `${rounded > 0 ? "+" : "−"}${Math.abs(rounded).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
const hatch = "bg-[repeating-linear-gradient(135deg,var(--color-graphite-300)_0_2px,transparent_2px_5px)]";

function Trend({ value, text }: { value: number; text: string }) {
  const flat = Math.abs(Math.round(value * 100)) === 0;
  return (
    <span className={cx("inline-flex items-center gap-1 font-body text-xs font-semibold whitespace-nowrap tabular-nums", flat ? "text-graphite-600" : value > 0 ? "text-success-700" : "text-danger-700")}>
      {!flat && <svg viewBox="0 0 12 12" aria-hidden="true" className={cx("size-3", value < 0 && "rotate-180")}><path d="M6 2.5 10 8H2Z" fill="currentColor" /></svg>}
      {text}
    </span>
  );
}

function Kpi({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  return (
    <div className="min-w-0 py-4 sm:px-5 sm:first:pl-0 lg:py-1">
      <dt className="font-body text-xs font-semibold text-graphite-600">{label}</dt>
      <dd className="mt-1.5 font-display text-[1.625rem] leading-none font-semibold tracking-[-0.02em] text-ink tabular-nums">{value}</dd>
      <dd className="mt-2 grid gap-1 font-body text-xs text-graphite-600">{children}</dd>
    </div>
  );
}

function niceDomain(values: number[]) {
  const low = Math.floor((Math.min(...values) - 0.02) * 20) / 20;
  const high = Math.ceil((Math.max(...values) + 0.02) * 20) / 20;
  return high - low < 0.1 ? [low - 0.05, high + 0.05] : [low, high];
}

const activationText = (marker: InstallMarker) =>
  `Ativação registrada em ${formatDay(marker.date)}: ${marker.plates.length > 1 ? "placas" : "placa"} ${marker.plates.join(" e ")}, ${marker.unit}.`;

function EvolutionChart({ option, markers, compare }: { option: EvolutionOption; markers: InstallMarker[]; compare: boolean }) {
  const points = option.current;
  const state = useColumns(points.length);
  const [hoverMarker, setHoverMarker] = useState<string | null>(null);
  const tableId = useId();
  const averages = points.map(point => point.cumulativeAverage).filter((value): value is number => value !== null);
  const [low, high] = niceDomain(averages);
  const ticks = [low, (low + high) / 2, high];
  const y = (value: number) => 100 - ((value - low) / (high - low)) * 100;
  const x = (index: number) => ((index + 0.5) / points.length) * 100;
  const maxCount = Math.max(1, ...points.map(point => point.count), ...(compare ? option.previous.map(point => point.count) : []));
  const path = points.map((point, index) => (point.cumulativeAverage === null ? "" : `${index === 0 ? "M" : "L"}${x(index)},${y(point.cumulativeAverage)}`)).join(" ");
  const markerIndex = (marker: InstallMarker) => points.findIndex(point => marker.date >= point.start && marker.date <= point.end);
  const visibleMarkers = markers.map((marker, order) => ({ ...marker, order: order + 1, index: markerIndex(marker) })).filter(marker => marker.index >= 0);
  const hiddenMarkers = markers.length - visibleMarkers.length;
  const active = state.active;
  const last = points.length - 1;
  const highlighted = visibleMarkers.find(marker => marker.date === hoverMarker);
  const labels = points.map((point, index) => {
    const previous = option.previous[index];
    return `${rangeLabel(point.start, point.end)}: média calculada ${formatAverage(point.cumulativeAverage)}, ${formatInt(point.count)} ${point.count === 1 ? "avaliação nova" : "avaliações novas"}${compare && previous ? `; período anterior, ${rangeLabel(previous.start, previous.end)}: ${formatInt(previous.count)}` : ""}`;
  });

  return (
    <div>
      <ul className="mb-5 flex flex-wrap gap-x-5 gap-y-2 font-body text-xs text-graphite-700" aria-label="Legenda">
        <li className="flex items-center gap-2"><span aria-hidden="true" className="h-0.5 w-4 rounded-full bg-cobalt-500" />Média calculada</li>
        <li className="flex items-center gap-2"><span aria-hidden="true" className="h-3 w-2.5 rounded-t-[3px] bg-ink" />Período atual <span className="text-graphite-600 tabular-nums">{rangeLabel(option.currentRange.start, option.currentRange.end)}</span></li>
        {compare && (
          <li className="flex items-center gap-2"><span aria-hidden="true" className={cx("h-3 w-2.5 rounded-t-[3px] border border-b-0 border-graphite-500", hatch)} />Período anterior <span className="text-graphite-600 tabular-nums">{rangeLabel(option.previousRange.start, option.previousRange.end)}</span></li>
        )}
        <li className="flex items-center gap-2"><span aria-hidden="true" className="flex size-4 items-center justify-center rounded-full bg-ink text-[0.5625rem] font-bold text-lime">1</span>Ativação de placa</li>
      </ul>

      <div className="relative" aria-describedby={tableId}>
        <p className="mb-8 font-body text-xs font-semibold text-graphite-600">Média calculada das avaliações <span className="font-normal">(duas casas)</span></p>
        <div className="relative ml-10 h-36 sm:h-44">
          {ticks.map(tick => (
            <span key={tick} aria-hidden="true" className="absolute -left-10 w-8 -translate-y-1/2 text-right font-body text-[0.6875rem] text-graphite-600 tabular-nums" style={{ top: `${y(tick)}%` }}>
              {formatAverage(tick)}
            </span>
          ))}
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full overflow-visible">
            {ticks.map(tick => <line key={tick} x1="0" x2="100" y1={y(tick)} y2={y(tick)} className="stroke-graphite-100" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
            {visibleMarkers.map(marker => (
              <line key={marker.date} x1={x(marker.index)} x2={x(marker.index)} y1="0" y2="100" strokeWidth="1" vectorEffect="non-scaling-stroke"
                className={cx("transition-[stroke] duration-150", marker.date === hoverMarker ? "stroke-ink" : "stroke-graphite-500")}
                strokeDasharray={marker.date === hoverMarker ? undefined : "3 3"} />
            ))}
            <path d={path} fill="none" className="stroke-cobalt-500" strokeWidth="2.25" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            {active !== null && <line x1={x(active)} x2={x(active)} y1="0" y2="100" className="stroke-ink" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
          </svg>
          {points.map((point, index) => point.cumulativeAverage !== null && (
            <span key={point.key} aria-hidden="true" className={cx("absolute block -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white transition-[width,height] duration-150",
              index === active ? "size-3.5 bg-ink" : index === last ? "size-3 bg-cobalt-500" : "size-2 bg-cobalt-500")}
              style={{ left: `${x(index)}%`, top: `${y(point.cumulativeAverage)}%` }} />
          ))}
          {points[last]?.cumulativeAverage != null && active === null && (
            <span aria-hidden="true" className="absolute -translate-x-1/2 -translate-y-[175%] rounded-md bg-white/90 px-1 font-display text-aux font-semibold text-ink tabular-nums"
              style={{ left: `${x(last)}%`, top: `${y(points[last].cumulativeAverage as number)}%` }}>{formatAverage(points[last].cumulativeAverage)}</span>
          )}
          {/* Marcadores de ativação: focáveis, com dica própria; realçam a linha e o item da lista. */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10">
            {visibleMarkers.map(marker => (
              <button key={marker.date} type="button" aria-label={activationText(marker)} aria-describedby={`${tableId}-ativacao`}
                onMouseEnter={() => setHoverMarker(marker.date)} onMouseLeave={() => setHoverMarker(null)}
                onFocus={() => setHoverMarker(marker.date)} onBlur={() => setHoverMarker(null)}
                className={cx(focusRing, "pointer-events-auto absolute flex size-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full")}
                style={{ left: `${x(marker.index)}%` }}>
                <span aria-hidden="true" className={cx("flex size-5 items-center justify-center rounded-full bg-ink font-body text-[0.625rem] font-bold text-lime ring-2 ring-white transition-transform duration-150",
                  marker.date === hoverMarker && "scale-125")}>{marker.order}</span>
              </button>
            ))}
            {highlighted && (
              <div role="status" className="absolute z-20 mt-5 w-60 max-w-[calc(100vw-4rem)] rounded-field bg-ink px-3 py-2.5 font-body text-xs text-paper shadow-overlay"
                style={x(highlighted.index) < 55 ? { left: `${x(highlighted.index)}%` } : { right: `${100 - x(highlighted.index)}%` }}>
                <p className="flex items-center gap-1.5 font-semibold"><span aria-hidden="true" className="size-1.5 rounded-full bg-lime" />Ativação registrada em {formatDay(highlighted.date)}</p>
                <p className="mt-1 text-graphite-300">{highlighted.plates.length > 1 ? "Placas" : "Placa"} {highlighted.plates.join(" e ")}, {highlighted.unit}. A instalação física pode ter acontecido em outra data.</p>
              </div>
            )}
          </div>
        </div>

        <p className="mt-6 mb-2 flex items-baseline justify-between font-body text-xs font-semibold text-graphite-600">
          <span>Avaliações novas por {option.unit}</span><span className="tabular-nums">máx. {formatInt(maxCount)}</span>
        </p>
        <div className="ml-10 flex h-24 items-end border-b border-graphite-200 sm:h-28" aria-hidden="true">
          {points.map((point, index) => {
            const previous = option.previous[index];
            const partial = option.partialLast && index === last;
            return (
              <span key={point.key} className="flex h-full min-w-0 flex-1 items-end justify-center gap-[3px] px-[2px] sm:gap-1 sm:px-1.5">
                {compare && previous && (
                  <span className={cx("block w-2/5 max-w-4 rounded-t-[3px] border border-b-0 border-graphite-500 transition-opacity duration-150", hatch, active !== null && active !== index && "opacity-40")}
                    style={{ height: `${(previous.count / maxCount) * 100}%`, minHeight: previous.count > 0 ? 2 : 0 }} />
                )}
                <span className={cx("block origin-bottom rounded-t-[3px] transition-[opacity,background-color] duration-150 motion-safe:animate-grow-y", compare ? "w-2/5 max-w-4" : "w-3/5 max-w-6",
                  index === active ? "bg-cobalt-500" : partial ? "bg-ink/45" : "bg-ink", active !== null && active !== index && "opacity-40")}
                  style={{ height: `${(point.count / maxCount) * 100}%`, minHeight: point.count > 0 ? 2 : 0, animationDelay: `${index * 20}ms` }} />
              </span>
            );
          })}
        </div>
        <div className="ml-10"><XLabels labels={points.map(point => point.label)} /></div>

        <div className="absolute inset-0 left-10"><HitColumns count={points.length} labels={labels} state={state} /></div>

        {active !== null && (
          <div className="pointer-events-none absolute inset-0 left-10"><ChartTooltip index={active} count={points.length}>
            <p className="text-xs text-graphite-300">{rangeLabel(points[active].start, points[active].end)}{option.partialLast && active === last ? " (mês em andamento)" : ""}</p>
            <p className="mt-1.5 flex items-center justify-between gap-4 text-aux"><span className="text-graphite-300">Média calculada</span><strong className="font-display tabular-nums">{formatAverage(points[active].cumulativeAverage)}</strong></p>
            <p className="mt-1 flex items-center justify-between gap-4 text-aux"><span className="text-graphite-300">Avaliações novas</span><strong className="font-display tabular-nums">{formatInt(points[active].count)}</strong></p>
            {points[active].average !== null && (
              <p className="mt-1 flex items-center justify-between gap-4 text-aux"><span className="text-graphite-300">Média das novas</span><strong className="font-display tabular-nums">{formatAverage(points[active].average)}</strong></p>
            )}
            {compare && option.previous[active] && (
              <div className="mt-2 border-t border-graphite-700 pt-2">
                <p className="text-xs text-graphite-300">Período anterior: {rangeLabel(option.previous[active].start, option.previous[active].end)}</p>
                <p className="mt-1 flex items-center justify-between gap-4 text-aux"><span className="text-graphite-300">Avaliações novas</span><strong className="font-display tabular-nums">{formatInt(option.previous[active].count)}</strong></p>
              </div>
            )}
            {visibleMarkers.filter(marker => marker.index === active).map(marker => (
              <p key={marker.date} className="mt-2 flex items-start gap-1.5 border-t border-graphite-700 pt-2 text-xs text-paper">
                <span aria-hidden="true" className="mt-1 size-1.5 shrink-0 rounded-full bg-lime" />Ativação de {marker.plates.join(" e ")} em {formatDay(marker.date)}
              </p>
            ))}
          </ChartTooltip></div>
        )}
      </div>

      <div id={tableId} className="sr-only">
        <table>
          <caption>Média calculada e avaliações novas por {option.unit}{compare ? ", com o período anterior de mesma duração" : ""}</caption>
          <thead><tr><th scope="col">Período</th><th scope="col">Média calculada</th><th scope="col">Avaliações novas</th>{compare && <th scope="col">Período anterior</th>}</tr></thead>
          <tbody>
            {points.map((point, index) => (
              <tr key={point.key}><th scope="row">{rangeLabel(point.start, point.end)}</th><td>{formatAverage(point.cumulativeAverage)}</td><td>{point.count}</td>{compare && <td>{option.previous[index]?.count ?? "—"}</td>}</tr>
            ))}
          </tbody>
        </table>
        <p id={`${tableId}-ativacao`}>A data marcada é a ativação registrada no sistema; a instalação física pode ter sido em outra data.</p>
      </div>

      {(visibleMarkers.length > 0 || hiddenMarkers > 0) && (
        <div className="mt-5 border-t border-graphite-100 pt-4">
          <ul className="grid gap-1 sm:grid-cols-2 sm:gap-x-6">
            {visibleMarkers.map(marker => (
              <li key={marker.date} onMouseEnter={() => setHoverMarker(marker.date)} onMouseLeave={() => setHoverMarker(null)}
                className={cx("-mx-2 flex items-start gap-2.5 rounded-field px-2 py-1.5 font-body text-xs text-graphite-700 transition-colors duration-150", marker.date === hoverMarker && "bg-graphite-50")}>
                <span aria-hidden="true" className="mt-px flex size-5 shrink-0 items-center justify-center rounded-full bg-ink text-[0.625rem] font-bold text-lime">{marker.order}</span>
                <span><span className="font-semibold text-ink">Ativação em {formatDay(marker.date)}</span>: {marker.plates.length > 1 ? "placas" : "placa"} {marker.plates.join(" e ")}, {marker.unit}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 font-body text-xs text-graphite-600">
            {hiddenMarkers > 0 && `${hiddenMarkers === 1 ? "1 ativação aconteceu" : `${hiddenMarkers} ativações aconteceram`} antes deste período. `}
            Datas de ativação registradas no sistema; a instalação física não é registrada e pode ter sido em outro dia.
          </p>
        </div>
      )}
    </div>
  );
}

export function ReputationEvolution({ options, markers, months, pace }: { options: EvolutionOption[]; markers: InstallMarker[]; months: MonthRow[]; pace: PaceData | null }) {
  const [selected, setSelected] = useState(options[0].key);
  const [compare, setCompare] = useState(true);
  const [showMonths, setShowMonths] = useState(false);
  const compareId = useId();
  const monthsId = useId();
  const option = options.find(item => item.key === selected) ?? options[0];
  const { summary, previousSummary } = option;
  const ratingChange = summary.ratingEnd !== null && summary.ratingStart !== null ? summary.ratingEnd - summary.ratingStart : 0;
  const volumeChange = previousSummary.newReviews === 0 ? null : (summary.newReviews - previousSummary.newReviews) / previousSummary.newReviews;
  const averageChange = summary.newAverage !== null && previousSummary.newAverage !== null ? summary.newAverage - previousSummary.newAverage : null;

  return (
    <div className="rounded-panel border border-graphite-200 bg-white">
      <div className="flex flex-col gap-3 border-b border-graphite-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div role="group" aria-label="Período do gráfico" className="flex w-full gap-1 rounded-full border border-graphite-200 bg-paper p-1 sm:inline-flex sm:w-fit">
          {options.map(item => (
            <button key={item.key} type="button" aria-pressed={item.key === selected} onClick={() => setSelected(item.key)}
              className={cx(focusRing, "min-h-10 flex-1 rounded-full px-2 font-body text-xs font-semibold whitespace-nowrap transition-[color,background-color,transform] duration-150 active:scale-[0.97] sm:flex-none sm:px-4",
                item.key === selected ? "bg-ink text-paper" : "text-graphite-600 hover:text-ink")}>{item.label}</button>
          ))}
        </div>
        <label htmlFor={compareId} className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 font-body text-aux font-medium text-graphite-700">
          <input id={compareId} type="checkbox" checked={compare} onChange={event => setCompare(event.target.checked)} className={cx(focusRing, "size-4 accent-ink")} />
          Comparar com o período anterior
        </label>
      </div>

      <dl className="grid grid-cols-2 px-4 sm:px-6 lg:grid-cols-4 lg:divide-x lg:divide-graphite-100 lg:py-5 [&>*:nth-child(odd)]:pr-3 max-lg:[&>*:nth-child(n+3)]:border-t max-lg:[&>*:nth-child(n+3)]:border-graphite-100">
        <Kpi label="Nota exibida pelo Google" value={formatRating(summary.ratingEnd)}>
          <span>Média calculada: <strong className="font-semibold text-ink tabular-nums">{formatAverage(summary.ratingEnd)}</strong></span>
          <Trend value={ratingChange} text={`${signed2(ratingChange)} no período`} />
        </Kpi>
        <Kpi label="Avaliações novas" value={formatInt(summary.newReviews)}>
          {volumeChange === null ? <span>sem base anterior</span> : <span><Trend value={volumeChange} text={`${volumeChange > 0 ? "+" : volumeChange < 0 ? "−" : ""}${formatPercent(Math.abs(volumeChange))}`} /> contra {formatInt(previousSummary.newReviews)}</span>}
        </Kpi>
        <Kpi label="Média das novas" value={formatAverage(summary.newAverage)}>
          {averageChange === null ? <span>sem base anterior</span> : <span><Trend value={averageChange} text={signed2(averageChange)} /> contra {formatAverage(previousSummary.newAverage)}</span>}
        </Kpi>
        {pace && (
          <Kpi label="Ritmo desde a 1ª ativação" value={`${one.format(pace.afterPerMonth)}/mês`}>
            <span>Nos {formatInt(pace.beforeDays)} dias anteriores: {one.format(pace.beforePerMonth)}/mês</span>
          </Kpi>
        )}
      </dl>

      {option.partialLast && (
        <p className="mx-4 mb-1 flex items-start gap-2 rounded-field bg-graphite-50 px-3 py-2 font-body text-xs text-graphite-700 sm:mx-6">
          <Icon name="info" className="mt-px size-4 shrink-0 text-graphite-500" />
          O mês atual vai até {formatDay(option.currentRange.end)}. Para comparar de forma justa, o período anterior usa os mesmos dias do mês ({rangeLabel(option.previousRange.start, option.previousRange.end)}).
        </p>
      )}

      <div className="border-t border-graphite-100 px-4 pt-5 pb-5 sm:px-6">
        <EvolutionChart key={option.key} option={option} markers={markers} compare={compare} />
      </div>

      <div className="border-t border-graphite-100">
        <button type="button" onClick={() => setShowMonths(value => !value)} aria-expanded={showMonths} aria-controls={monthsId}
          className={cx(focusRing, "flex min-h-13 w-full items-center justify-between gap-3 px-4 font-body text-aux font-semibold text-ink transition-colors duration-150 hover:bg-graphite-50 sm:px-6", !showMonths && "rounded-b-panel")}>
          Evolução mês a mês, últimos 12 meses
          <Icon name="chevronDown" className={cx("size-4 text-graphite-500 transition-transform duration-150", showMonths && "rotate-180")} />
        </button>
        {showMonths && (
          <div id={monthsId} className="px-4 pb-5 motion-safe:animate-rise sm:px-6">
            <table className="w-full border-collapse text-left font-body">
              <caption className="sr-only">Evolução mensal: avaliações novas e média calculada no fim de cada mês</caption>
              <thead>
                <tr className="border-b border-graphite-200 text-xs text-graphite-600">
                  <th scope="col" className="py-2 pr-2 font-semibold">Mês</th>
                  <th scope="col" className="py-2 pr-2 text-right font-semibold">Novas</th>
                  <th scope="col" className="hidden py-2 pr-2 text-right font-semibold sm:table-cell">Média das novas</th>
                  <th scope="col" className="py-2 pr-2 text-right font-semibold">Média no fim</th>
                  <th scope="col" className="py-2 text-right font-semibold">Variação</th>
                </tr>
              </thead>
              <tbody>
                {[...months].reverse().map(row => (
                  <tr key={row.key} className="border-b border-graphite-100 text-aux tabular-nums transition-colors duration-150 hover:bg-graphite-50">
                    <th scope="row" className="py-2.5 pr-2 font-medium text-graphite-700">
                      <span className="capitalize">{row.label}</span>
                      {row.partial && <span className="ml-1.5 text-xs font-normal text-graphite-600">(em andamento)</span>}
                      {row.installs > 0 && <span className="ml-1.5 inline-flex rounded-full bg-ink px-1.5 py-0.5 align-middle text-[0.625rem] font-bold text-lime" title="Mês com ativação de placa NFC">NFC</span>}
                    </th>
                    <td className="py-2.5 pr-2 text-right font-semibold text-ink">{formatInt(row.count)}</td>
                    <td className="hidden py-2.5 pr-2 text-right text-graphite-700 sm:table-cell">{formatAverage(row.average)}</td>
                    <td className="py-2.5 pr-2 text-right text-graphite-700">{formatAverage(row.ratingEnd)}</td>
                    <td className="py-2.5 text-right">{row.ratingDelta === null ? "—" : <Trend value={row.ratingDelta} text={signed2(row.ratingDelta)} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 font-body text-xs text-graphite-600">Médias calculadas a partir das avaliações (média simples). O Google exibe a nota com uma casa e não publica o próprio cálculo, por isso pode haver diferença.</p>
          </div>
        )}
      </div>
    </div>
  );
}
