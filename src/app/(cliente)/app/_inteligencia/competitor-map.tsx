"use client";

import { useState } from "react";
import { InlineBar } from "@/components/ui/charts";
import { cx, focusRing } from "@/components/ui/cx";
import type { CompetitorCategory, DemoCompetitor } from "@/lib/reviews/demo-data";
import { formatInt, formatKm, formatRating, formatSignedRating, plural } from "@/lib/reviews/format";
import { competitorsWithin, type CompetitorEntry } from "@/lib/reviews/insights";

const radii = [0.5, 1, 2, 3] as const;
const SIZE = 320;
const CENTER = SIZE / 2;
const PLOT = SIZE / 2 - 22;

function Segmented<T extends string | number>({ label, value, options, onChange }: {
  label: string; value: T; options: [T, string][]; onChange: (value: T) => void;
}) {
  return (
    <div>
      <p className="font-body text-xs font-semibold text-graphite-600">{label}</p>
      <div className="mt-1.5 max-w-full overflow-x-auto [scrollbar-width:none]">
      <div role="group" aria-label={label} className="inline-flex w-max gap-1 rounded-full border border-graphite-200 bg-white p-1">
        {options.map(([key, text]) => (
          <button key={String(key)} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
            className={cx(focusRing, "min-h-9 rounded-full px-3.5 font-body text-xs font-semibold whitespace-nowrap transition-colors duration-150",
              value === key ? "bg-ink text-paper" : "text-graphite-600 hover:text-ink")}>{text}</button>
        ))}
      </div>
      </div>
    </div>
  );
}

// Mapa CONCEITUAL: distância e direção ilustrativas a partir da própria unidade; não é o Google Maps nem ranking do Google.
export function CompetitorMap({ own, originName, competitors, categories }: {
  own: CompetitorEntry; originName: string; competitors: DemoCompetitor[]; categories: CompetitorCategory[];
}) {
  const [radius, setRadius] = useState<number>(1);
  const [category, setCategory] = useState<CompetitorCategory | "all">(own.category);
  const [hovered, setHovered] = useState<string | null>(null);
  const visible = competitorsWithin(competitors, radius, category).sort((a, b) => a.distanceKm - b.distanceKm);
  const rows: CompetitorEntry[] = [own, ...visible.map(item => ({ ...item, own: false }))];
  const maxReviews = Math.max(...rows.map(row => row.reviewCount));
  const better = visible.filter(item => item.rating > own.rating).length;
  const bigger = visible.filter(item => item.reviewCount > own.reviewCount).length;
  const categoryText = category === "all" ? "estabelecimentos" : category.toLowerCase() === "padaria" ? "padarias" : category.toLowerCase() === "confeitaria" ? "confeitarias" : "cafeterias";
  const none = category === "all" ? "Nenhum" : "Nenhuma";
  const point = (item: DemoCompetitor) => {
    const distance = (item.distanceKm / radius) * PLOT;
    const angle = (item.bearingDeg * Math.PI) / 180;
    return { x: CENTER + distance * Math.sin(angle), y: CENTER - distance * Math.cos(angle) };
  };
  const dot = (count: number) => 5 + Math.sqrt(count) * 0.55;

  return (
    <div>
      <div className="flex flex-wrap gap-x-6 gap-y-4 [&>*]:min-w-0 [&>*]:max-w-full">
        <Segmented label="Categoria" value={category} onChange={setCategory}
          options={[["all", "Todas"], ...categories.map(item => [item, item] as [CompetitorCategory, string])]} />
        <Segmented label="Raio" value={radius} onChange={setRadius} options={radii.map(value => [value, formatKm(value)] as [number, string])} />
      </div>

      <p aria-live="polite" className="mt-6 max-w-[62ch] font-display text-[1.125rem] leading-snug font-semibold text-ink sm:text-h3">
        {visible.length === 0
          ? `Nenhum estabelecimento desta categoria até ${formatKm(radius)}. Amplie o raio para comparar.`
          : `Até ${formatKm(radius)} há ${plural(visible.length, categoryText === "estabelecimentos" ? "estabelecimento" : categoryText.slice(0, -1), categoryText)}. ${better === 0 ? `${none} tem nota maior que a sua` : `${formatInt(better)} ${better === 1 ? "tem" : "têm"} nota maior que a sua`}; ${bigger === 0 ? `${none.toLowerCase()} tem mais avaliações.` : `${formatInt(bigger)} ${bigger === 1 ? "tem" : "têm"} mais avaliações.`}`}
      </p>

      <div className="mt-8 grid items-start gap-8 lg:grid-cols-[minmax(0,22rem)_1fr] lg:gap-12">
        <figure className="mx-auto w-full max-w-[22rem]">
          <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={`Mapa conceitual com ${plural(visible.length, "estabelecimento", "estabelecimentos")} ao redor da sua unidade, até ${formatKm(radius)}.`} className="w-full">
            <circle cx={CENTER} cy={CENTER} r={PLOT} className="fill-white stroke-graphite-200" strokeWidth="1" />
            <circle cx={CENTER} cy={CENTER} r={PLOT / 2} className="fill-none stroke-graphite-200" strokeWidth="1" strokeDasharray="3 4" />
            <line x1={CENTER} x2={CENTER} y1={CENTER - PLOT} y2={CENTER + PLOT} className="stroke-graphite-100" strokeWidth="1" />
            <line x1={CENTER - PLOT} x2={CENTER + PLOT} y1={CENTER} y2={CENTER} className="stroke-graphite-100" strokeWidth="1" />
            <text x={CENTER + 4} y={CENTER - PLOT / 2 - 4} className="fill-graphite-600 font-body text-[10px]">{formatKm(radius / 2)}</text>
            <text x={CENTER + 4} y={CENTER - PLOT - 4} className="fill-graphite-600 font-body text-[10px]">{formatKm(radius)}</text>
            {visible.map(item => {
              const { x, y } = point(item);
              const active = hovered === item.id;
              return (
                <g key={item.id} onMouseEnter={() => setHovered(item.id)} onMouseLeave={() => setHovered(null)}>
                  <circle cx={x} cy={y} r={Math.max(12, dot(item.reviewCount))} className="fill-transparent" />
                  <circle cx={x} cy={y} r={dot(item.reviewCount)} strokeWidth="2"
                    className={cx("stroke-white transition-[opacity] duration-150", item.rating > own.rating ? "fill-cobalt-500" : "fill-graphite-500",
                      hovered && !active ? "opacity-30" : "opacity-90")} />
                  {active && <circle cx={x} cy={y} r={dot(item.reviewCount) + 4} className="fill-none stroke-ink" strokeWidth="1.5" />}
                </g>
              );
            })}
            <circle cx={CENTER} cy={CENTER} r={dot(own.reviewCount) + 3} className="fill-lime" />
            <circle cx={CENTER} cy={CENTER} r={dot(own.reviewCount)} className="fill-ink" />
          </svg>
          <figcaption className="mt-3 grid gap-1.5 font-body text-xs text-graphite-600">
            <span className="flex items-center gap-2"><span aria-hidden="true" className="size-3 rounded-full bg-ink ring-2 ring-lime" />Sua unidade, no centro</span>
            <span className="flex items-center gap-2"><span aria-hidden="true" className="size-3 rounded-full bg-cobalt-500" />Nota maior que a sua</span>
            <span className="flex items-center gap-2"><span aria-hidden="true" className="size-3 rounded-full bg-graphite-500" />Nota igual ou menor</span>
            <span>Tamanho do ponto: volume de avaliações. Posições ilustrativas.</span>
          </figcaption>
        </figure>

        <div className="min-w-0">
          <table className="w-full border-collapse text-left font-body">
            <caption className="sr-only">Comparação de nota e volume de avaliações até {formatKm(radius)}</caption>
            <thead>
              <tr className="border-b border-graphite-200 text-xs text-graphite-600">
                <th scope="col" className="py-2 pr-3 font-semibold">Estabelecimento</th>
                <th scope="col" className="py-2 pr-3 text-right font-semibold">Nota</th>
                <th scope="col" className="w-[38%] py-2 pl-2 font-semibold">Avaliações</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.id} onMouseEnter={() => !row.own && setHovered(row.id)} onMouseLeave={() => setHovered(null)}
                  className={cx("border-b border-graphite-200 align-top transition-colors duration-150", row.own ? "bg-ink text-paper" : hovered === row.id && "bg-white")}>
                  <th scope="row" className={cx("py-3.5 pr-3 text-aux font-semibold", row.own && "pl-3")}>
                    <span className="flex items-center gap-2">
                      {row.own && <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-lime" />}
                      <span className="min-w-0 break-words">{row.own ? "Você" : row.name}</span>
                    </span>
                    <span className={cx("mt-0.5 block text-xs font-medium", row.own ? "text-graphite-300" : "text-graphite-600")}>
                      {row.own ? originName : `${row.category}, a ${formatKm(row.distanceKm)}`}
                    </span>
                  </th>
                  <td className="py-3.5 pr-3 text-right tabular-nums">
                    <span className="font-display text-aux font-semibold">{formatRating(row.rating)}</span>
                    {!row.own && (
                      <span className={cx("block text-xs font-medium", row.rating > own.rating ? "text-cobalt-600" : "text-graphite-600")}>
                        {formatSignedRating(row.rating - own.rating)}
                      </span>
                    )}
                  </td>
                  <td className={cx("py-3.5 pl-2 tabular-nums", row.own && "pr-3")}>
                    <span className="text-aux font-semibold">{formatInt(row.reviewCount)}</span>
                    <InlineBar ratio={row.reviewCount / maxReviews} highlight={row.own} className={cx("mt-1.5", row.own && "bg-graphite-700")} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
