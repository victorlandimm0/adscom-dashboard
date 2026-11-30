"use client";

import { useState } from "react";
import { cx, focusRing } from "@/components/ui/cx";
import { SegmentedControl } from "@/components/ui/segmented";
import type { CompetitorCategory, DemoCompetitor } from "@/lib/reviews/demo-data";
import { formatInt, formatKm, formatRating, formatSignedRating, plural } from "@/lib/reviews/format";
import { competitorsWithin, type CompetitorEntry } from "@/lib/reviews/insights";

// Concorrentes por proximidade (refinamento premium, 27/11/2026). Mapa CONCEITUAL: distância e direção são
// ilustrativas a partir da própria unidade; não é o Google Maps nem ranking do Google. Tudo derivado de
// competitorsWithin (filtro) e dos campos do dataset (nota, volume, distância): nenhuma métrica nova.

const radii = [0.5, 1, 2, 3] as const;
const SIZE = 360;
const CENTER = SIZE / 2;
const PLOT = SIZE / 2 - 26;
type Sort = "distance" | "rating" | "reviews";

const initials = (name: string) => name.split(/\s+/).filter(word => word.length > 2).slice(0, 2).map(word => word[0]).join("").toUpperCase();
const shortName = (name: string) => (name.length > 16 ? `${name.slice(0, 15).trimEnd()}…` : name);

function Stat({ value, label, tone = "ink" }: { value: number; label: string; tone?: "ink" | "cobalt" }) {
  return (
    <div className="min-w-0 rounded-card bg-paper px-3 py-3 sm:px-4">
      <p className={cx("font-display text-[1.5rem] leading-none font-bold tracking-[-0.03em] tabular-nums", tone === "cobalt" && value > 0 ? "text-cobalt-600" : "text-ink")}>{formatInt(value)}</p>
      <p className="mt-1.5 font-body text-xs leading-snug text-graphite-600">{label}</p>
    </div>
  );
}

export function CompetitorMap({ own, originName, competitors, categories }: {
  own: CompetitorEntry; originName: string; competitors: DemoCompetitor[]; categories: CompetitorCategory[];
}) {
  const [radius, setRadius] = useState<number>(1);
  const [category, setCategory] = useState<CompetitorCategory | "all">(own.category);
  const [sort, setSort] = useState<Sort>("distance");
  const [hovered, setHovered] = useState<string | null>(null);

  const visible = competitorsWithin(competitors, radius, category);
  const sorted = [...visible].sort((a, b) => sort === "rating" ? b.rating - a.rating || a.distanceKm - b.distanceKm
    : sort === "reviews" ? b.reviewCount - a.reviewCount : a.distanceKm - b.distanceKm);
  const maxReviews = Math.max(own.reviewCount, ...visible.map(item => item.reviewCount));
  const better = visible.filter(item => item.rating > own.rating).length;
  const bigger = visible.filter(item => item.reviewCount > own.reviewCount).length;
  const noun = category === "all" ? ["estabelecimento", "estabelecimentos"] : category === "Padaria" ? ["padaria", "padarias"] : category === "Confeitaria" ? ["confeitaria", "confeitarias"] : ["cafeteria", "cafeterias"];
  const none = category === "all" ? "Nenhum" : "Nenhuma";
  const nextRadius = radii.find(value => value > radius);
  const point = (item: DemoCompetitor) => {
    const distance = (item.distanceKm / radius) * PLOT;
    const angle = (item.bearingDeg * Math.PI) / 180;
    return { x: CENTER + distance * Math.sin(angle), y: CENTER - distance * Math.cos(angle) };
  };
  const dot = (count: number) => 6 + Math.sqrt(count) * 0.55;
  const active = visible.find(item => item.id === hovered) ?? null;
  const labelAll = visible.length <= 6;

  return (
    <div>
      {/* Filtros: categoria e raio. Mudar o raio reescala o mapa (os pontos deslizam para a nova posição). */}
      <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="mb-1.5 font-body text-xs font-semibold text-graphite-600">Categoria</p>
          <SegmentedControl label="Categoria" value={category} onChange={setCategory}
            options={[["all", "Todas"], ...categories.map(item => [item, item] as const)]} />
        </div>
        <div className="min-w-0">
          <p className="mb-1.5 font-body text-xs font-semibold text-graphite-600">Raio</p>
          <SegmentedControl label="Raio" value={radius} onChange={setRadius} options={radii.map(value => [value, formatKm(value)] as const)} />
        </div>
      </div>

      <div className="mt-7 grid gap-5 border-t border-graphite-200 pt-7 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        <p aria-live="polite" className="max-w-[46ch] font-display text-[1.25rem] leading-snug font-semibold tracking-[-0.015em] text-ink sm:text-[1.5rem]">
          {visible.length === 0
            ? `${none} ${noun[0]} até ${formatKm(radius)}.`
            : <>Até {formatKm(radius)}, {plural(visible.length, noun[0], noun[1])}. {better === 0 ? `${none} com nota maior que a sua.` : <span className="text-cobalt-600">{formatInt(better)} com nota maior que a sua.</span>}</>}
        </p>
        <div className="grid grid-cols-3 gap-2 sm:gap-3 lg:w-[26rem]">
          <Stat value={visible.length} label={`no raio de ${formatKm(radius)}`} />
          <Stat value={better} label="com nota maior" tone="cobalt" />
          <Stat value={bigger} label="com mais avaliações" />
        </div>
      </div>

      <div className="mt-8 grid items-start gap-8 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:gap-12 [&>*]:min-w-0">
        <figure className="relative mx-auto w-full max-w-[24rem]" onMouseLeave={() => setHovered(null)}>
          <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={`Mapa conceitual com ${plural(visible.length, "estabelecimento", "estabelecimentos")} ao redor da sua unidade, até ${formatKm(radius)}. A lista ao lado traz os mesmos dados.`} className="w-full overflow-visible">
            <defs>
              <radialGradient id="radar-fill" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="var(--color-cobalt-50)" />
                <stop offset="100%" stopColor="#fff" />
              </radialGradient>
            </defs>
            <circle cx={CENTER} cy={CENTER} r={PLOT} fill="url(#radar-fill)" className="stroke-graphite-200" strokeWidth="1" />
            {[0.25, 0.5, 0.75].map(step => (
              <circle key={step} cx={CENTER} cy={CENTER} r={PLOT * step} fill="none" className={step === 0.5 ? "stroke-graphite-300" : "stroke-graphite-200"} strokeWidth="1" strokeDasharray={step === 0.5 ? "4 4" : "2 5"} />
            ))}
            <line x1={CENTER} x2={CENTER} y1={CENTER - PLOT} y2={CENTER + PLOT} className="stroke-graphite-200" strokeWidth="1" opacity="0.7" />
            <line x1={CENTER - PLOT} x2={CENTER + PLOT} y1={CENTER} y2={CENTER} className="stroke-graphite-200" strokeWidth="1" opacity="0.7" />
            <text x={CENTER} y={CENTER - PLOT - 9} textAnchor="middle" className="fill-graphite-500 font-body text-[10px] font-semibold">N</text>
            {([[0.5, radius / 2], [1, radius]] as const).map(([step, km]) => (
              // Rótulos dos anéis no eixo norte, logo à direita da linha (faixa onde os rótulos dos pontos não chegam).
              <g key={step} transform={`translate(${CENTER + 5}, ${CENTER - PLOT * step + 11})`}>
                <rect x="-1" y="-9" width={formatKm(km).length * 5.6 + 10} height="14" rx="7" className="fill-white stroke-graphite-200" strokeWidth="1" />
                <text x="4" y="1.5" className="fill-graphite-600 font-body text-[9.5px] font-semibold">{formatKm(km)}</text>
              </g>
            ))}

            {visible.map(item => {
              const { x, y } = point(item);
              const isActive = hovered === item.id;
              const right = x < CENTER + PLOT * 0.35;
              const r = dot(item.reviewCount);
              return (
                <g key={item.id} tabIndex={0} role="img" className="cursor-pointer outline-none"
                  aria-label={`${item.name}: nota ${formatRating(item.rating)}, ${plural(item.reviewCount, "avaliação", "avaliações")}, a ${formatKm(item.distanceKm)}`}
                  onMouseEnter={() => setHovered(item.id)} onFocus={() => setHovered(item.id)} onBlur={() => setHovered(null)}
                  style={{ transform: `translate(${x}px, ${y}px)`, transition: "transform 500ms var(--ease-out-soft)" }}>
                  <circle r={Math.max(14, r + 4)} className="fill-transparent" />
                  {isActive && <circle r={r + 5} className="fill-none stroke-ink" strokeWidth="1.5" />}
                  <circle r={r} strokeWidth="2" className={cx("stroke-white transition-opacity duration-200 motion-safe:animate-fade-in", item.rating > own.rating ? "fill-cobalt-500" : "fill-graphite-500", hovered && !isActive ? "opacity-30" : "opacity-95")} />
                  {(labelAll || isActive) && (
                    <text x={right ? r + 6 : -(r + 6)} y="3.5" textAnchor={right ? "start" : "end"} paintOrder="stroke" stroke="#fff" strokeWidth="3" strokeLinejoin="round"
                      className={cx("font-body text-[10.5px] font-semibold transition-opacity duration-200", hovered && !isActive ? "fill-graphite-500 opacity-60" : "fill-ink")}>
                      {shortName(item.name)} <tspan className="fill-graphite-600 font-medium">{formatRating(item.rating)}</tspan>
                    </text>
                  )}
                </g>
              );
            })}

            <circle cx={CENTER} cy={CENTER} r={dot(own.reviewCount) + 8} className="fill-lime" opacity="0.35" />
            <circle cx={CENTER} cy={CENTER} r={dot(own.reviewCount) + 3} className="fill-lime" />
            <circle cx={CENTER} cy={CENTER} r={dot(own.reviewCount)} className="fill-ink" />
            <text x={CENTER} y={CENTER + dot(own.reviewCount) + 22} textAnchor="middle" paintOrder="stroke" stroke="#fff" strokeWidth="3" className="fill-ink font-body text-[10.5px] font-bold">Você {formatRating(own.rating)}</text>
          </svg>

          {active && (() => {
            const { x, y } = point(active);
            const left = x / SIZE < 0.55;
            return (
              <div role="status" className="pointer-events-none absolute z-10 w-52 rounded-field bg-ink px-3.5 py-3 font-body text-paper shadow-overlay"
                style={{ top: `${(y / SIZE) * 100}%`, ...(left ? { left: `calc(${(x / SIZE) * 100}% + 18px)` } : { right: `calc(${100 - (x / SIZE) * 100}% + 18px)` }), transform: "translateY(-50%)" }}>
                <p className="text-aux font-semibold">{active.name}</p>
                <p className="text-xs text-graphite-300">{active.category}, a {formatKm(active.distanceKm)}</p>
                <div className="mt-2.5 grid grid-cols-2 gap-2 border-t border-graphite-700 pt-2.5 text-xs">
                  <span><span className="block text-graphite-300">Nota</span><strong className="font-display text-aux tabular-nums">{formatRating(active.rating)}</strong> <span className={active.rating > own.rating ? "text-cobalt-100" : "text-graphite-300"}>({formatSignedRating(active.rating - own.rating)})</span></span>
                  <span><span className="block text-graphite-300">Avaliações</span><strong className="font-display text-aux tabular-nums">{formatInt(active.reviewCount)}</strong></span>
                </div>
              </div>
            );
          })()}

          <figcaption className="mt-4 flex flex-wrap justify-center gap-x-4 gap-y-1.5 font-body text-xs text-graphite-600">
            <span className="flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-full bg-ink ring-2 ring-lime" />Sua unidade</span>
            <span className="flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-full bg-cobalt-500" />Nota maior que a sua</span>
            <span className="flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-full bg-graphite-500" />Igual ou menor</span>
            <span className="w-full text-center text-graphite-500">Tamanho do ponto: volume de avaliações. Posições ilustrativas.</span>
          </figcaption>
        </figure>

        <div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-display text-body font-semibold text-ink">Lado a lado</h3>
            <SegmentedControl label="Ordenar por" value={sort} onChange={setSort} fill={false} size="sm"
              options={[["distance", "Distância"], ["rating", "Nota"], ["reviews", "Avaliações"]]} />
          </div>

          <div className="mt-4 flex items-center gap-4 rounded-card bg-ink px-4 py-4 text-paper sm:px-5">
            <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-paper font-display text-xs font-bold text-ink ring-2 ring-lime">VC</span>
            <span className="min-w-0 flex-1">
              <span className="block font-body text-aux font-semibold">Você</span>
              <span className="block truncate font-body text-xs text-graphite-300">{originName}</span>
            </span>
            <span className="text-right">
              <span className="block font-display text-[1.375rem] leading-none font-bold tabular-nums">{formatRating(own.rating)}</span>
              <span className="mt-1 block font-body text-xs text-graphite-300 tabular-nums">{plural(own.reviewCount, "avaliação", "avaliações")}</span>
            </span>
          </div>

          {sorted.length === 0 ? (
            <div className="mt-3 rounded-card border border-dashed border-graphite-300 px-5 py-8 text-center">
              <p className="font-body text-aux text-graphite-700">{none} {noun[0]} até {formatKm(radius)} nesta demonstração.</p>
              {nextRadius && (
                <button type="button" onClick={() => setRadius(nextRadius)}
                  className={cx(focusRing, "mt-3 inline-flex min-h-10 items-center rounded-full border border-graphite-300 bg-white px-4 font-body text-xs font-semibold text-ink transition-[border-color,transform] duration-150 hover:border-ink active:scale-[0.97]")}>
                  Ampliar para {formatKm(nextRadius)}
                </button>
              )}
            </div>
          ) : (
            <ul className="mt-2" aria-label={`Estabelecimentos até ${formatKm(radius)}, ordenados por ${sort === "distance" ? "distância" : sort === "rating" ? "nota" : "avaliações"}`}>
              {sorted.map(item => {
                const higher = item.rating > own.rating;
                const diff = item.rating - own.rating;
                const ratio = own.reviewCount > 0 ? item.reviewCount / own.reviewCount : null;
                return (
                  <li key={item.id} onMouseEnter={() => setHovered(item.id)} onMouseLeave={() => setHovered(null)}
                    className={cx("grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-field border-b border-graphite-200 px-1 py-3.5 transition-colors duration-150 sm:grid-cols-[2.5rem_minmax(0,1fr)_4.5rem_minmax(11rem,14rem)] sm:px-3",
                      hovered === item.id && "border-transparent bg-paper")}>
                    <span aria-hidden="true" className={cx("flex size-10 items-center justify-center rounded-full font-display text-xs font-bold", higher ? "bg-cobalt-50 text-cobalt-700" : "bg-graphite-100 text-graphite-700")}>{initials(item.name)}</span>
                    <span className="min-w-0">
                      <span className="block truncate font-body text-aux font-semibold text-ink">{item.name}</span>
                      <span className="block font-body text-xs text-graphite-600">{item.category}, a {formatKm(item.distanceKm)}</span>
                    </span>
                    <span className="text-right">
                      <span className="block font-display text-body font-bold text-ink tabular-nums">{formatRating(item.rating)}</span>
                      <span className={cx("mt-0.5 inline-flex rounded-full px-1.5 font-body text-[0.6875rem] font-semibold tabular-nums", higher ? "bg-cobalt-50 text-cobalt-700" : "bg-graphite-100 text-graphite-600")}>
                        {Math.abs(diff) < 0.05 ? "igual" : formatSignedRating(diff)}<span className="sr-only"> em relação à sua nota</span>
                      </span>
                    </span>
                    <span className="col-span-2 col-start-2 sm:col-span-1 sm:col-start-auto">
                      <span className="flex items-baseline justify-between gap-2 font-body text-xs whitespace-nowrap text-graphite-600 tabular-nums">
                        <span><span className="font-semibold text-ink">{formatInt(item.reviewCount)}</span> avaliações</span>
                        {ratio !== null && ratio >= 1.05 && <span>{ratio.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}× as suas</span>}
                      </span>
                      <span aria-hidden="true" className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-graphite-100">
                        <span className={cx("block h-full origin-left rounded-full motion-safe:animate-grow-x", higher ? "bg-cobalt-500" : "bg-graphite-500")} style={{ width: `${(item.reviewCount / maxReviews) * 100}%` }} />
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
