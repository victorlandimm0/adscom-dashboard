import { useId } from "react";
import { cx } from "./cx";

// Primitivas de dados sem estado (servem a Server e Client Components).

// Variação: o texto carrega o sinal; a cor só reforça. "neutral" para métricas sem direção boa/ruim.
export type DeltaSense = "up-good" | "down-good" | "neutral";
export function Delta({ value, label, sense = "up-good", className }: {
  value: number; label: string | null; sense?: DeltaSense; className?: string;
}) {
  if (label === null) return <span className={cx("font-body text-xs font-semibold text-graphite-600", className)}>sem base anterior</span>;
  const good = sense === "neutral" || value === 0 ? null : (value > 0) === (sense === "up-good");
  return (
    <span className={cx("inline-flex items-center gap-0.5 font-body text-xs font-semibold whitespace-nowrap tabular-nums",
      good === null ? "text-graphite-600" : good ? "text-success-700" : "text-danger-700", className)}>
      {value !== 0 && (
        <svg viewBox="0 0 12 12" aria-hidden="true" className={cx("size-3", value < 0 && "rotate-180")}>
          <path d="M6 2.5 10 8H2Z" fill="currentColor" />
        </svg>
      )}
      {label}
    </span>
  );
}

// Estrelas com preenchimento parcial (a última recebe a fração). Decorativas: o número vem ao lado.
// gold: fundo claro (dourado com contorno escuro, legível a 3:1); gold-dark: sobre o preto.
export type StarTone = "ink" | "lime" | "gold" | "gold-dark";
const starTones: Record<StarTone, { empty: string; full: string; stroke?: string }> = {
  ink: { empty: "fill-graphite-200", full: "fill-ink" },
  lime: { empty: "fill-graphite-700", full: "fill-lime" },
  gold: { empty: "fill-graphite-100 stroke-graphite-300", full: "fill-star stroke-star-edge", stroke: "1.4" },
  "gold-dark": { empty: "fill-graphite-700", full: "fill-star-bright" },
};
const starPath = "m12 2.8 2.8 5.7 6.3.9-4.6 4.4 1.1 6.2L12 17l-5.6 3 1.1-6.2-4.6-4.4 6.3-.9Z";

export function StarRating({ value, className, tone = "ink" }: { value: number; className?: string; tone?: StarTone }) {
  const id = useId();
  const style = starTones[tone];
  return (
    <span aria-hidden="true" className={cx("inline-flex gap-0.5", className)}>
      {[0, 1, 2, 3, 4].map(index => {
        const fill = Math.max(0, Math.min(1, value - index));
        return (
          <svg key={index} viewBox="0 0 24 24" className="size-[1em] overflow-visible">
            <defs>
              <clipPath id={`${id}-${index}`}><rect x="-2" y="-2" width={24 * fill + (fill === 1 ? 4 : 2)} height="28" /></clipPath>
            </defs>
            <path d={starPath} className={style.empty} strokeWidth={style.stroke} strokeLinejoin="round" />
            <path d={starPath} clipPath={`url(#${id}-${index})`} className={style.full} strokeWidth={style.stroke} strokeLinejoin="round" />
          </svg>
        );
      })}
    </span>
  );
}

// Medidor de progresso de meta: trilho, preenchimento e rótulo acessível.
export function Meter({ ratio, label, tone = "cobalt" }: { ratio: number; label: string; tone?: "cobalt" | "success" }) {
  const value = Math.round(Math.max(0, Math.min(1, ratio)) * 100);
  return (
    <div role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-label={label}
      className="h-2 w-full overflow-hidden rounded-full bg-graphite-100">
      <div className={cx("h-full origin-left rounded-full motion-safe:animate-grow-x", tone === "success" ? "bg-success-700" : "bg-cobalt-500")}
        style={{ width: `${value}%` }} />
    </div>
  );
}

// Barra horizontal fina para comparar valores numa lista (o número fica sempre ao lado, em texto).
export function InlineBar({ ratio, highlight = false, className }: { ratio: number; highlight?: boolean; className?: string }) {
  return (
    <span aria-hidden="true" className={cx("block h-1.5 overflow-hidden rounded-full bg-graphite-100", className)}>
      <span className={cx("block h-full rounded-full", highlight ? "bg-cobalt-500" : "bg-graphite-500")}
        style={{ width: `${Math.max(2, Math.round(Math.max(0, Math.min(1, ratio)) * 100))}%` }} />
    </span>
  );
}
