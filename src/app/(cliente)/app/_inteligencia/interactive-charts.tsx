"use client";

import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { cx, focusRing } from "@/components/ui/cx";
import { formatDay, formatInt, formatRating } from "@/lib/reviews/format";

// Gráficos da Central (ilhas de cliente). Regras: um eixo por painel (nunca eixo duplo), dica ao passar o mouse
// E ao focar pelo teclado (setas movem a coluna), e tabela equivalente para leitores de tela.

export interface TrendPoint { key: string; label: string; start: string; end: string; count: number; cumulativeAverage: number | null }
export interface ChartMarker { date: string; label: string }

export const rangeLabel = (start: string, end: string) => (start === end ? formatDay(start) : `${formatDay(start)} a ${formatDay(end)}`);

export function useColumns(length: number) {
  const [active, setActive] = useState<number | null>(null);
  const [focusIndex, setFocusIndex] = useState(length - 1);
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const delta = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const jump = event.key === "Home" ? 0 : event.key === "End" ? length - 1 : null;
    if (!delta && jump === null) return;
    event.preventDefault();
    const next = jump ?? Math.max(0, Math.min(length - 1, focusIndex + delta));
    setFocusIndex(next);
    setActive(next);
    (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
  };
  return { active, setActive, focusIndex, setFocusIndex, onKeyDown };
}

// Camada de colunas clicáveis: alvo maior que a marca, uma parada de tabulação (tabindex itinerante).
export function HitColumns({ count, labels, state }: { count: number; labels: string[]; state: ReturnType<typeof useColumns> }) {
  return (
    <div className="absolute inset-0 flex" onMouseLeave={() => state.setActive(null)}>
      {Array.from({ length: count }, (_, index) => (
        <button key={index} type="button" tabIndex={index === state.focusIndex ? 0 : -1} aria-label={labels[index]}
          onMouseEnter={() => state.setActive(index)} onFocus={() => { state.setActive(index); state.setFocusIndex(index); }}
          onBlur={() => state.setActive(null)} onKeyDown={state.onKeyDown}
          className={cx(focusRing, "h-full flex-1 cursor-default touch-manipulation rounded-md focus-visible:outline-offset-0")} />
      ))}
    </div>
  );
}

export function ChartTooltip({ index, count, children }: { index: number; count: number; children: ReactNode }) {
  const center = ((index + 0.5) / count) * 100;
  // Ao lado da linha-guia, dentro do gráfico: à direita na metade esquerda e à esquerda na metade direita.
  const style = center < 50 ? { left: `calc(${center}% + 14px)` } : { right: `calc(${100 - center}% + 14px)` };
  return (
    <div role="status" className="pointer-events-none absolute top-4 z-10" style={style}>
      <div className="min-w-44 rounded-field bg-ink px-3 py-2.5 font-body text-paper shadow-overlay">{children}</div>
    </div>
  );
}

export function XLabels({ labels }: { labels: string[] }) {
  return (
    <div className="mt-2 flex" aria-hidden="true">
      {labels.map((label, index) => (
        <span key={index} className={cx("min-w-0 flex-1 text-center font-body text-[0.6875rem] whitespace-nowrap text-graphite-600 tabular-nums",
          (labels.length - 1 - index) % 2 === 1 && "max-sm:invisible")}>{label}</span>
      ))}
    </div>
  );
}

// Evolução da reputação: nota exibida no perfil (média acumulada) e avaliações novas, em dois painéis com o mesmo eixo X.
export function ReputationTrend({ week, month, markers }: { week: TrendPoint[]; month?: TrendPoint[]; markers: ChartMarker[] }) {
  const [granularity, setGranularity] = useState<"week" | "month">("week");
  const points = granularity === "month" && month ? month : week;
  const state = useColumns(points.length);
  const tableId = useId();
  const averages = points.map(point => point.cumulativeAverage).filter((value): value is number => value !== null);
  const low = Math.floor((Math.min(...averages) - 0.04) * 20) / 20;
  const high = Math.ceil((Math.max(...averages) + 0.04) * 20) / 20;
  const y = (value: number) => 100 - ((value - low) / (high - low || 1)) * 100;
  const maxCount = Math.max(1, ...points.map(point => point.count));
  const x = (index: number) => ((index + 0.5) / points.length) * 100;
  const path = points.map((point, index) => (point.cumulativeAverage === null ? "" : `${index === 0 ? "M" : "L"}${x(index)},${y(point.cumulativeAverage)}`)).join(" ");
  const markerAt = points.map(point => markers.filter(marker => marker.date >= point.start && marker.date <= point.end));
  const last = points.length - 1;
  const active = state.active;
  const labels = points.map((point, index) => `${rangeLabel(point.start, point.end)}: nota ${formatRating(point.cumulativeAverage)}, ${formatInt(point.count)} ${point.count === 1 ? "avaliação nova" : "avaliações novas"}${markerAt[index].length ? `. ${markerAt[index].map(marker => marker.label).join("; ")}` : ""}`);

  return (
    <div>
      {month && (
        <div role="group" aria-label="Agrupar por" className="mb-6 inline-flex gap-1 rounded-full border border-graphite-200 bg-white p-1">
          {(["week", "month"] as const).map(value => (
            <button key={value} type="button" aria-pressed={granularity === value} onClick={() => { setGranularity(value); state.setFocusIndex((value === "month" ? month : week).length - 1); }}
              className={cx(focusRing, "min-h-9 rounded-full px-3.5 font-body text-xs font-semibold transition-colors duration-150",
                granularity === value ? "bg-ink text-paper" : "text-graphite-600 hover:text-ink")}>
              {value === "week" ? "Por semana" : "Por mês"}
            </button>
          ))}
        </div>
      )}
      <div className="relative" aria-describedby={tableId}>
        <div className="grid gap-5 [&>*]:min-w-0">
          <div>
            <p className={cx("flex", markerAt.some(list => list.length > 0) ? "mb-8" : "mb-3", "items-baseline justify-between font-body text-xs font-semibold text-graphite-600")}>
              <span>Nota exibida no perfil</span><span className="tabular-nums">{formatRating(low)} a {formatRating(high)}</span>
            </p>
            <div className="relative h-28 border-b border-graphite-200">
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full overflow-visible">
                <line x1="0" x2="100" y1="50" y2="50" className="stroke-graphite-100" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                {markerAt.map((list, index) => list.length > 0 && (
                  <line key={index} x1={x(index)} x2={x(index)} y1="-8" y2="100" className="stroke-graphite-500" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
                ))}
                <path d={path} fill="none" className="stroke-cobalt-500" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                {active !== null && <line x1={x(active)} x2={x(active)} y1="0" y2="100" className="stroke-ink" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
              </svg>
              {points.map((point, index) => point.cumulativeAverage !== null && (index === last || index === 0 || index === active) && (
                <span key={point.key} aria-hidden="true" className="absolute"
                  style={{ left: `${x(index)}%`, top: `${y(point.cumulativeAverage)}%`, transform: "translate(-50%, -50%)" }}>
                  <span className={cx("block size-2.5 rounded-full border-2 border-white", index === active ? "bg-ink" : "bg-cobalt-500")} />
                  {(index === last || index === 0) && index !== active && (
                    <span className={cx("absolute bottom-3 font-display text-aux font-semibold text-ink tabular-nums", index === 0 ? "left-0" : "right-0")}>
                      {formatRating(point.cumulativeAverage)}
                    </span>
                  )}
                </span>
              ))}
              {markerAt.map((list, index) => list.length > 0 && (
                <span key={index} aria-hidden="true" className="absolute -top-3 inline-flex -translate-x-1/2 items-center gap-1 rounded-full bg-ink px-2 py-0.5 font-body text-[0.625rem] font-semibold whitespace-nowrap text-paper"
                  style={{ left: `${x(index)}%` }}>
                  <span className="size-1.5 rounded-full bg-lime" />{list.length > 1 ? `${list.length} placas` : "Placa NFC"}
                </span>
              ))}
            </div>
          </div>
          <div>
            <p className="mb-2 flex items-baseline justify-between font-body text-xs font-semibold text-graphite-600">
              <span>Avaliações novas</span><span className="tabular-nums">máx. {formatInt(maxCount)}</span>
            </p>
            <div className="flex h-24 items-end border-b border-graphite-200" aria-hidden="true">
              {points.map((point, index) => (
                <span key={point.key} className="flex h-full min-w-0 flex-1 flex-col justify-end px-[3px] sm:px-1.5">
                  {(index === last || index === active) && point.count > 0 && (
                    <span className="mb-1 text-center font-body text-xs font-semibold text-ink tabular-nums">{point.count}</span>
                  )}
                  <span className={cx("mx-auto block w-full max-w-7 origin-bottom rounded-t-[4px] motion-safe:animate-grow-y", index === active ? "bg-ink" : index === last ? "bg-cobalt-500" : "bg-graphite-300")}
                    style={{ height: `${(point.count / maxCount) * 100}%`, minHeight: point.count > 0 ? 2 : 0, animationDelay: `${index * 25}ms` }} />
                </span>
              ))}
            </div>
            <XLabels labels={points.map(point => point.label)} />
          </div>
        </div>
        <HitColumns count={points.length} labels={labels} state={state} />
        {active !== null && (
          <ChartTooltip index={active} count={points.length}>
            <p className="text-xs text-graphite-300">{rangeLabel(points[active].start, points[active].end)}</p>
            <p className="mt-1.5 flex items-center justify-between gap-4 text-aux">
              <span className="flex items-center gap-2 text-graphite-300"><span aria-hidden="true" className="h-0.5 w-3 rounded-full bg-cobalt-100" />Nota no perfil</span>
              <strong className="font-display tabular-nums">{formatRating(points[active].cumulativeAverage)}</strong>
            </p>
            <p className="mt-1 flex items-center justify-between gap-4 text-aux">
              <span className="flex items-center gap-2 text-graphite-300"><span aria-hidden="true" className="h-0.5 w-3 rounded-full bg-graphite-300" />Avaliações novas</span>
              <strong className="font-display tabular-nums">{formatInt(points[active].count)}</strong>
            </p>
            {markerAt[active].map(marker => (
              <p key={marker.label} className="mt-2 flex items-center gap-1.5 border-t border-graphite-700 pt-2 text-xs text-paper">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-lime" />{marker.label}
              </p>
            ))}
          </ChartTooltip>
        )}
      </div>
      <div id={tableId} className="sr-only"><table>
        <caption>Nota exibida no perfil e avaliações novas por {granularity === "week" ? "semana" : "mês"}</caption>
        <thead><tr><th scope="col">Período</th><th scope="col">Nota no perfil</th><th scope="col">Avaliações novas</th></tr></thead>
        <tbody>
          {points.map(point => (
            <tr key={point.key}><th scope="row">{rangeLabel(point.start, point.end)}</th><td>{formatRating(point.cumulativeAverage)}</td><td>{point.count}</td></tr>
          ))}
        </tbody>
      </table></div>
    </div>
  );
}

export interface ViewsPoint { key: string; label: string; start: string; end: string; searchViews: number; mapsViews: number }

// Visualizações do perfil por semana: Maps (linha contínua azul) e Pesquisa (linha tracejada preta), mesmo eixo.
export function ViewsTrend({ points, granularity = "week" }: { points: ViewsPoint[]; granularity?: "week" | "month" }) {
  const state = useColumns(points.length);
  const tableId = useId();
  const max = Math.max(1, ...points.flatMap(point => [point.searchViews, point.mapsViews]));
  const top = Math.ceil((max * 1.08) / 500) * 500;
  const x = (index: number) => ((index + 0.5) / points.length) * 100;
  const y = (value: number) => 100 - (value / top) * 100;
  const line = (pick: (point: ViewsPoint) => number) => points.map((point, index) => `${index === 0 ? "M" : "L"}${x(index)},${y(pick(point))}`).join(" ");
  const active = state.active;
  const last = points.length - 1;
  const series = [
    { key: "maps", label: "Google Maps", value: (point: ViewsPoint) => point.mapsViews, stroke: "stroke-cobalt-500", dash: undefined, dot: "bg-cobalt-500" },
    { key: "search", label: "Pesquisa Google", value: (point: ViewsPoint) => point.searchViews, stroke: "stroke-ink", dash: "5 4", dot: "bg-ink" },
  ];
  const labels = points.map(point => `${rangeLabel(point.start, point.end)}: Maps ${formatInt(point.mapsViews)}, Pesquisa ${formatInt(point.searchViews)} visualizações`);
  return (
    <div>
      <ul className="mb-5 flex flex-wrap gap-x-5 gap-y-1 font-body text-xs font-semibold text-graphite-700" aria-label="Legenda">
        <li className="flex items-center gap-2"><svg aria-hidden="true" className="h-2 w-5" viewBox="0 0 20 8"><path d="M0 4h20" className="stroke-cobalt-500" strokeWidth="2" /></svg>Google Maps</li>
        <li className="flex items-center gap-2"><svg aria-hidden="true" className="h-2 w-5" viewBox="0 0 20 8"><path d="M0 4h20" className="stroke-ink" strokeWidth="2" strokeDasharray="5 4" /></svg>Pesquisa Google</li>
      </ul>
      <div className="relative" aria-describedby={tableId}>
        <div className="relative h-44 border-b border-graphite-200">
          <span aria-hidden="true" className="absolute top-0 left-0 -translate-y-full pb-1 font-body text-[0.6875rem] text-graphite-600 tabular-nums">{formatInt(top)}</span>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full overflow-visible">
            {[0, 50].map(level => <line key={level} x1="0" x2="100" y1={level} y2={level} className="stroke-graphite-100" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
            {series.map(item => (
              <path key={item.key} d={line(item.value)} fill="none" className={item.stroke} strokeWidth="2" strokeDasharray={item.dash}
                strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            ))}
            {active !== null && <line x1={x(active)} x2={x(active)} y1="0" y2="100" className="stroke-graphite-500" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
          </svg>
          {series.map(item => [active ?? last].map(index => (
            <span key={`${item.key}-${index}`} aria-hidden="true" className={cx("absolute block size-2.5 rounded-full border-2 border-white", item.dot)}
              style={{ left: `${x(index)}%`, top: `${y(item.value(points[index]))}%`, transform: "translate(-50%, -50%)" }} />
          )))}
        </div>
        <XLabels labels={points.map(point => point.label)} />
        <HitColumns count={points.length} labels={labels} state={state} />
        {active !== null && (
          <ChartTooltip index={active} count={points.length}>
            <p className="text-xs text-graphite-300">{rangeLabel(points[active].start, points[active].end)}</p>
            {series.map(item => (
              <p key={item.key} className="mt-1.5 flex items-center justify-between gap-4 text-aux">
                <span className="flex items-center gap-2 text-graphite-300">
                  <span aria-hidden="true" className={cx("h-0.5 w-3 rounded-full", item.key === "maps" ? "bg-cobalt-100" : "bg-paper")} />{item.label}
                </span>
                <strong className="font-display tabular-nums">{formatInt(item.value(points[active]))}</strong>
              </p>
            ))}
          </ChartTooltip>
        )}
      </div>
      <div id={tableId} className="sr-only"><table>
        <caption>Visualizações do perfil por {granularity === "week" ? "semana" : "mês"}</caption>
        <thead><tr><th scope="col">{granularity === "week" ? "Semana" : "Mês"}</th><th scope="col">Google Maps</th><th scope="col">Pesquisa Google</th></tr></thead>
        <tbody>
          {points.map(point => (
            <tr key={point.key}><th scope="row">{rangeLabel(point.start, point.end)}</th><td>{point.mapsViews}</td><td>{point.searchViews}</td></tr>
          ))}
        </tbody>
      </table></div>
    </div>
  );
}
