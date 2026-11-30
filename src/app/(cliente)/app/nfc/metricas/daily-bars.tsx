"use client";

import { useState, type KeyboardEvent } from "react";
import { cx } from "@/components/ui/cx";

// Barras diárias de UMA série (Etapa 3). Sem eixo duplo: cada medida tem o próprio gráfico (pequenos múltiplos).
// Dica ao passar o mouse ou ao navegar com as setas; a tabela equivalente fica disponível para leitores de tela.
const fullDate = new Intl.DateTimeFormat("pt-BR", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", timeZone: "UTC" });
const asDate = (iso: string) => new Date(`${iso}T12:00:00Z`);

export function DailyBars({ title, total, delta, days, unit }: {
  title: string; total: number; delta: number | null; unit: [string, string];
  days: { date: string; value: number }[];
}) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...days.map(day => day.value));
  const shown = active ?? days.length - 1;
  const point = days[shown];
  const onKey = (event: KeyboardEvent) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (event.key === "Home") { setActive(0); event.preventDefault(); }
    else if (event.key === "End") { setActive(days.length - 1); event.preventDefault(); }
    else if (step) { setActive(Math.min(days.length - 1, Math.max(0, shown + step))); event.preventDefault(); }
  };
  const plural = (value: number) => `${value.toLocaleString("pt-BR")} ${value === 1 ? unit[0] : unit[1]}`;

  return (
    <figure className="flex flex-col rounded-card border border-graphite-200 bg-white p-5">
      <figcaption className="flex items-start justify-between gap-3">
        <span>
          <span className="block font-body text-aux font-semibold text-graphite-700">{title}</span>
          <span className="mt-1 block font-display text-[2rem] leading-none font-bold tracking-[-0.04em] text-ink tabular-nums">{total.toLocaleString("pt-BR")}</span>
        </span>
        {delta !== null && (
          <span className={cx("mt-0.5 shrink-0 rounded-full px-2 py-0.5 font-body text-xs font-semibold tabular-nums", delta >= 0 ? "bg-graphite-100 text-ink" : "bg-graphite-100 text-graphite-700")}>
            {delta >= 0 ? "+" : "−"}{Math.abs(Math.round(delta * 100))}%<span className="sr-only"> em relação ao período anterior</span>
          </span>
        )}
      </figcaption>

      <p aria-live="polite" className="mt-4 h-5 font-body text-xs text-graphite-600 tabular-nums">
        <span className="font-semibold text-ink">{plural(point.value)}</span> em {fullDate.format(asDate(point.date))}
      </p>
      <div role="img" tabIndex={0} aria-label={`${title}: gráfico diário. Use as setas para ler cada dia; a tabela a seguir traz os mesmos números.`} onKeyDown={onKey} onMouseLeave={() => setActive(null)} onBlur={() => setActive(null)}
        className="mt-2 flex h-28 items-end gap-px rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cobalt-500">
        {days.map((day, index) => (
          <span key={day.date} onMouseEnter={() => setActive(index)} className="flex h-full min-w-0 flex-1 items-end">
            <span className={cx("block w-full origin-bottom rounded-t-[2px] transition-colors duration-150 motion-safe:animate-grow-y",
              index === shown && active !== null ? "bg-cobalt-500" : "bg-ink")}
              style={{ height: `${Math.max(2, (day.value / max) * 100)}%` }} />
          </span>
        ))}
      </div>
      <div aria-hidden="true" className="mt-2 flex justify-between font-body text-xs text-graphite-500 tabular-nums">
        <span>{shortDate.format(asDate(days[0].date))}</span><span>{shortDate.format(asDate(days.at(-1)!.date))}</span>
      </div>
      <div className="sr-only">
        <table>
          <caption>{title} por dia</caption>
          <thead><tr><th scope="col">Dia</th><th scope="col">{unit[1]}</th></tr></thead>
          <tbody>{days.map(day => <tr key={day.date}><th scope="row">{fullDate.format(asDate(day.date))}</th><td>{day.value}</td></tr>)}</tbody>
        </table>
      </div>
    </figure>
  );
}
