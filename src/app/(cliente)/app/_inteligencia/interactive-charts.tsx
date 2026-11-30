"use client";

import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { cx, focusRing } from "@/components/ui/cx";
import { SegmentedControl } from "@/components/ui/segmented";
import { formatDay, formatInt, formatRating, formatSignedRating } from "@/lib/reviews/format";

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

// ===== Refinamento premium (27/11/2026): Evolução histórica (Relatórios) e visualizações (Presença/Relatórios) =====
// Mesmas fontes de dados de antes; só a apresentação mudou. Um eixo por painel, rótulo direto no último ponto,
// eixo Y com três marcas, linha desenhada uma vez ao entrar (motion-safe) e dica por mouse ou teclado.

const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
const signedPercent = (ratio: number) => `${ratio >= 0 ? "+" : "−"}${Math.abs(Math.round(ratio * 100))}%`;
// Duas casas para as marcas do eixo da nota (a faixa costuma ser estreita, ex.: 4,40 a 4,55).
const twoDecimals = (value: number) => value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Indicador do cabeçalho dos gráficos: valor grande, rótulo e variação em texto (nunca só cor).
function ChartStat({ label, value, note, swatch }: { label: string; value: string; note?: ReactNode; swatch?: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="flex items-center gap-2 font-body text-xs font-semibold text-graphite-600">{swatch}{label}</p>
      <p className="mt-1 font-display text-[1.5rem] leading-none font-bold tracking-[-0.03em] text-ink tabular-nums sm:text-[1.625rem]">{value}</p>
      {note && <p className="mt-1.5 font-body text-xs text-graphite-600 tabular-nums">{note}</p>}
    </div>
  );
}

function YTicks({ ticks, format }: { ticks: { value: number; y: number }[]; format: (value: number) => string }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-10">
      {ticks.map(tick => (
        <span key={tick.value} className="absolute right-2 -translate-y-1/2 font-body text-[0.6875rem] text-graphite-500 tabular-nums" style={{ top: `${tick.y}%` }}>{format(tick.value)}</span>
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
  const gradientId = `rep-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const averages = points.map(point => point.cumulativeAverage).filter((value): value is number => value !== null);
  const low = Math.floor((Math.min(...averages) - 0.04) * 20) / 20;
  const high = Math.ceil((Math.max(...averages) + 0.04) * 20) / 20;
  const y = (value: number) => 100 - ((value - low) / (high - low || 1)) * 100;
  const maxCount = Math.max(1, ...points.map(point => point.count));
  const x = (index: number) => ((index + 0.5) / points.length) * 100;
  const valid = points.map((point, index) => ({ point, index, value: point.cumulativeAverage })).filter((entry): entry is { point: TrendPoint; index: number; value: number } => entry.value !== null);
  const path = valid.map(({ index, value }, order) => `${order === 0 ? "M" : "L"}${x(index)},${y(value)}`).join(" ");
  const area = valid.length ? `${path} L${x(valid[valid.length - 1].index)},100 L${x(valid[0].index)},100 Z` : "";
  // Marcadores numerados por data; a legenda abaixo do gráfico diz o que cada número é.
  const windowStart = points[0]?.start ?? "", windowEnd = points[points.length - 1]?.end ?? "";
  const numbered = [...markers].filter(marker => marker.date >= windowStart && marker.date <= windowEnd)
    .sort((a, b) => a.date.localeCompare(b.date)).map((marker, order) => ({ ...marker, number: order + 1 }));
  const outside = markers.length - numbered.length;
  const markerAt = points.map(point => numbered.filter(marker => marker.date >= point.start && marker.date <= point.end));
  const last = points.length - 1;
  const active = state.active;
  const unit = granularity === "week" ? ["semana", "semanas"] : ["mês", "meses"];
  const firstValue = valid[0]?.value ?? null;
  const lastValue = valid[valid.length - 1]?.value ?? null;
  const change = firstValue !== null && lastValue !== null ? lastValue - firstValue : null;
  const totalNew = points.reduce((sum, point) => sum + point.count, 0);
  const ticks = [high, (high + low) / 2, low].map(value => ({ value, y: y(value) }));
  const labels = points.map((point, index) => `${rangeLabel(point.start, point.end)}: nota ${formatRating(point.cumulativeAverage)}, ${formatInt(point.count)} ${point.count === 1 ? "avaliação nova" : "avaliações novas"}${markerAt[index].length ? `. ${markerAt[index].map(marker => marker.label).join("; ")}` : ""}`);
  const switchTo = (value: "week" | "month") => { setGranularity(value); state.setActive(null); state.setFocusIndex((value === "month" && month ? month : week).length - 1); };

  return (
    <div>
      {/* Controle acima dos indicadores em qualquer largura: os três números ficam em linha sem quebrar rótulos. */}
      <div className="flex flex-col-reverse items-start gap-5">
        <div className="grid flex-1 grid-cols-3 gap-4 sm:gap-6">
          <ChartStat label="Nota exibida" value={formatRating(lastValue)}
            note={change === null ? undefined : Math.abs(change) < 0.05 ? `estável em ${points.length} ${unit[1]}` : `${formatSignedRating(change)} em ${points.length} ${unit[1]}`} />
          <ChartStat label="Avaliações novas" value={formatInt(totalNew)} note={`em ${points.length} ${unit[1]}`} />
          <ChartStat label={`Média por ${unit[0]}`} value={(totalNew / points.length).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} note="avaliações novas" />
        </div>
        {month && <SegmentedControl label="Agrupar por" value={granularity} onChange={switchTo} size="sm" options={[["week", "Por semana"], ["month", "Por mês"]]} />}
      </div>

      <div className="relative mt-8" aria-describedby={tableId}>
        <div className="grid gap-6 [&>*]:min-w-0">
          <div>
            <p className="mb-4 font-body text-xs font-semibold text-graphite-600">Nota exibida no perfil</p>
            <div className="relative h-36 pl-10">
              <YTicks ticks={ticks} format={twoDecimals} />
              <div className="relative h-full">
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full overflow-visible">
                  <defs>
                    <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor="var(--color-cobalt-500)" stopOpacity="0.16" />
                      <stop offset="100%" stopColor="var(--color-cobalt-500)" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  {ticks.map(tick => <line key={tick.value} x1="0" x2="100" y1={tick.y} y2={tick.y} className="stroke-graphite-100" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
                  {markerAt.map((list, index) => list.length > 0 && (
                    <line key={index} x1={x(index)} x2={x(index)} y1="0" y2="100" className="stroke-graphite-300" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
                  ))}
                  <path key={`area-${granularity}`} d={area} fill={`url(#${gradientId})`} className="motion-safe:animate-reveal" />
                  <path key={`line-${granularity}`} d={path} fill="none" className="stroke-cobalt-500 motion-safe:animate-reveal" strokeWidth="2.25" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                  {active !== null && <line x1={x(active)} x2={x(active)} y1="0" y2="100" className="stroke-ink" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
                </svg>
                {valid.map(({ point, index, value }) => (
                  <span key={point.key} aria-hidden="true" className="absolute" style={{ left: `${x(index)}%`, top: `${y(value)}%`, transform: "translate(-50%, -50%)" }}>
                    <span className={cx("block rounded-full border-2 transition-colors duration-150",
                      index === active ? "size-3 border-white bg-ink" : index === last ? "size-3 border-white bg-cobalt-500 shadow-[0_0_0_4px_rgb(21_88_201/0.15)]" : "size-2 border-cobalt-500 bg-white")} />
                    {index === last && index !== active && (
                      <span className="absolute right-0 bottom-4 rounded-full bg-cobalt-500 px-1.5 py-px font-display text-xs font-semibold text-white tabular-nums">{formatRating(value)}</span>
                    )}
                  </span>
                ))}
                {markerAt.map((list, index) => list.length > 0 && (
                  <span key={index} aria-hidden="true" className="absolute -top-2.5 flex -translate-x-1/2 gap-0.5" style={{ left: `${x(index)}%` }}>
                    {list.map(marker => (
                      <span key={marker.number} className="flex size-5 items-center justify-center rounded-full bg-ink font-body text-[0.625rem] font-bold text-paper ring-2 ring-lime">{marker.number}</span>
                    ))}
                  </span>
                ))}
              </div>
            </div>
          </div>
          <div>
            <p className="mb-2 flex items-baseline justify-between font-body text-xs font-semibold text-graphite-600">
              <span>Avaliações novas por {unit[0]}</span><span className="tabular-nums">máx. {formatInt(maxCount)}</span>
            </p>
            <div className="pl-10">
              <div className="flex h-24 items-end border-b border-graphite-200" aria-hidden="true">
                {points.map((point, index) => (
                  <span key={`${granularity}-${point.key}`} className="flex h-full min-w-0 flex-1 flex-col justify-end px-[3px] sm:px-1.5">
                    {(index === last || index === active) && point.count > 0 && (
                      <span className="mb-1 text-center font-body text-xs font-semibold text-ink tabular-nums">{point.count}</span>
                    )}
                    <span className={cx("mx-auto block w-full max-w-7 origin-bottom rounded-t-[5px] transition-colors duration-150 motion-safe:animate-grow-y",
                      index === active ? "bg-ink" : index === last ? "bg-cobalt-500" : "bg-graphite-200")}
                      style={{ height: `${(point.count / maxCount) * 100}%`, minHeight: point.count > 0 ? 3 : 0, animationDelay: `${index * 25}ms` }} />
                  </span>
                ))}
              </div>
              <XLabels labels={points.map(point => point.label)} />
            </div>
          </div>
        </div>
        <div className="absolute inset-y-0 right-0 left-10"><HitColumns count={points.length} labels={labels} state={state} /></div>
        {active !== null && (
          <div className="pointer-events-none absolute inset-y-0 right-0 left-10">
            <ChartTooltip index={active} count={points.length}>
              <p className="text-xs text-graphite-300">{rangeLabel(points[active].start, points[active].end)}</p>
              <p className="mt-1.5 flex items-center justify-between gap-4 text-aux">
                <span className="flex items-center gap-2 text-graphite-300"><span aria-hidden="true" className="h-0.5 w-3 rounded-full bg-cobalt-100" />Nota no perfil</span>
                <strong className="font-display tabular-nums">{formatRating(points[active].cumulativeAverage)}</strong>
              </p>
              <p className="mt-1 flex items-center justify-between gap-4 text-aux">
                <span className="flex items-center gap-2 text-graphite-300"><span aria-hidden="true" className="size-2 rounded-[2px] bg-graphite-300" />Avaliações novas</span>
                <strong className="font-display tabular-nums">{formatInt(points[active].count)}</strong>
              </p>
              {markerAt[active].map(marker => (
                <p key={marker.number} className="mt-2 flex items-start gap-1.5 border-t border-graphite-700 pt-2 text-xs text-paper">
                  <span aria-hidden="true" className="mt-px flex size-4 shrink-0 items-center justify-center rounded-full bg-paper text-[0.5625rem] font-bold text-ink">{marker.number}</span>{marker.label}
                </p>
              ))}
            </ChartTooltip>
          </div>
        )}
      </div>

      {(numbered.length > 0 || outside > 0) && (
        <ol className="mt-6 grid gap-2 border-t border-graphite-100 pt-4">
          {numbered.map(marker => (
            <li key={marker.number} className="flex items-start gap-2 font-body text-xs text-graphite-700">
              <span aria-hidden="true" className="mt-px flex size-[1.125rem] shrink-0 items-center justify-center rounded-full bg-ink text-[0.5625rem] font-bold text-paper ring-2 ring-lime">{marker.number}</span>
              <span><span className="font-semibold text-ink">{formatDay(marker.date)}</span>: {marker.label}</span>
            </li>
          ))}
          {outside > 0 && <li className="font-body text-xs text-graphite-600">{outside === 1 ? "1 ativação aconteceu" : `${outside} ativações aconteceram`} antes do período exibido. Veja por mês para incluir.</li>}
        </ol>
      )}

      <div id={tableId} className="sr-only"><table>
        <caption>Nota exibida no perfil e avaliações novas por {unit[0]}</caption>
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

// Visualizações do perfil: Maps (linha azul com área) e Pesquisa (linha tracejada preta), mesmo eixo.
// O cabeçalho faz o papel de legenda: cada série com o valor do último período e a variação sobre o anterior.
export function ViewsTrend({ points, granularity = "week" }: { points: ViewsPoint[]; granularity?: "week" | "month" }) {
  const state = useColumns(points.length);
  const tableId = useId();
  const gradientId = `views-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const max = Math.max(1, ...points.flatMap(point => [point.searchViews, point.mapsViews]));
  const top = Math.ceil((max * 1.08) / 500) * 500;
  const x = (index: number) => ((index + 0.5) / points.length) * 100;
  const y = (value: number) => 100 - (value / top) * 100;
  const line = (pick: (point: ViewsPoint) => number) => points.map((point, index) => `${index === 0 ? "M" : "L"}${x(index)},${y(pick(point))}`).join(" ");
  const active = state.active;
  const last = points.length - 1;
  const unit = granularity === "week" ? "semana" : "mês";
  const series = [
    { key: "maps", label: "Google Maps", value: (point: ViewsPoint) => point.mapsViews, stroke: "stroke-cobalt-500", dash: undefined, dot: "bg-cobalt-500",
      swatch: <svg aria-hidden="true" className="h-2 w-4" viewBox="0 0 16 8"><path d="M0 4h16" className="stroke-cobalt-500" strokeWidth="2.5" /></svg> },
    { key: "search", label: "Pesquisa Google", value: (point: ViewsPoint) => point.searchViews, stroke: "stroke-ink", dash: "5 4", dot: "bg-ink",
      swatch: <svg aria-hidden="true" className="h-2 w-4" viewBox="0 0 16 8"><path d="M0 4h16" className="stroke-ink" strokeWidth="2.5" strokeDasharray="4 3" /></svg> },
  ];
  const ticks = [top, top / 2, 0].map(value => ({ value, y: y(value) }));
  const labels = points.map(point => `${rangeLabel(point.start, point.end)}: Maps ${formatInt(point.mapsViews)}, Pesquisa ${formatInt(point.searchViews)} visualizações`);
  return (
    <div>
      <div className="grid grid-cols-2 gap-4 sm:gap-6">
        {series.map(item => {
          const current = item.value(points[last]);
          const previous = points.length > 1 ? item.value(points[last - 1]) : 0;
          return (
            <ChartStat key={item.key} swatch={item.swatch} label={item.label} value={formatInt(current)}
              note={previous > 0 ? `${signedPercent((current - previous) / previous)} sobre ${unit === "semana" ? "a" : "o"} ${unit} anterior` : `${unit === "semana" ? "na última" : "no último"} ${unit}`} />
          );
        })}
      </div>
      <div className="relative mt-8" aria-describedby={tableId}>
        <div className="relative h-44 pl-10">
          <YTicks ticks={ticks} format={value => compact.format(value)} />
          <div className="relative h-full border-b border-graphite-200">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 size-full overflow-visible">
              <defs>
                <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-cobalt-500)" stopOpacity="0.14" />
                  <stop offset="100%" stopColor="var(--color-cobalt-500)" stopOpacity="0" />
                </linearGradient>
              </defs>
              {ticks.slice(0, 2).map(tick => <line key={tick.value} x1="0" x2="100" y1={tick.y} y2={tick.y} className="stroke-graphite-100" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
              <path d={`${line(series[0].value)} L${x(last)},100 L${x(0)},100 Z`} fill={`url(#${gradientId})`} className="motion-safe:animate-fade-in" />
              {series.map(item => (
                <path key={item.key} d={line(item.value)} fill="none" className={item.stroke} strokeWidth="2.25" strokeDasharray={item.dash}
                  strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
              ))}
              {active !== null && <line x1={x(active)} x2={x(active)} y1="0" y2="100" className="stroke-graphite-500" strokeWidth="1" vectorEffect="non-scaling-stroke" />}
            </svg>
            {series.map(item => [active ?? last].map(index => (
              <span key={`${item.key}-${index}`} aria-hidden="true" className={cx("absolute block size-3 rounded-full border-2 border-white shadow-[0_0_0_3px_rgb(3_4_7/0.06)]", item.dot)}
                style={{ left: `${x(index)}%`, top: `${y(item.value(points[index]))}%`, transform: "translate(-50%, -50%)" }} />
            )))}
          </div>
        </div>
        <div className="pl-10"><XLabels labels={points.map(point => point.label)} /></div>
        <div className="absolute inset-y-0 right-0 left-10"><HitColumns count={points.length} labels={labels} state={state} /></div>
        {active !== null && (
          <div className="pointer-events-none absolute inset-y-0 right-0 left-10">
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
          </div>
        )}
      </div>
      <dl className="mt-6 grid grid-cols-2 gap-4 border-t border-graphite-100 pt-4 sm:gap-6">
        {series.map(item => {
          const total = points.reduce((sum, point) => sum + item.value(point), 0);
          return (
            <div key={item.key} className="min-w-0">
              <dt className="font-body text-xs text-graphite-600">{item.label}, {points.length} {unit === "mês" ? "meses" : "semanas"}</dt>
              <dd className="mt-1 font-body text-aux font-semibold text-ink tabular-nums">{formatInt(total)} <span className="font-normal text-graphite-600">({formatInt(total / points.length)} por {unit})</span></dd>
            </div>
          );
        })}
      </dl>
      <div id={tableId} className="sr-only"><table>
        <caption>Visualizações do perfil por {unit}</caption>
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
