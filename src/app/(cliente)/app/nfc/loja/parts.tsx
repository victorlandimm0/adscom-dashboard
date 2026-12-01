"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icons";
import { MAX_PLATES_PER_ORDER, formatBRL, nextTier, priceOrder, tiers, BASE_PRICE_CENTS } from "@/lib/nfc/store/pricing";
import { useStore } from "./store-state";

// Peças da Loja (protótipo visual, 27/11/2026). Política comercial real; estoque, frete e pedidos simulados.

export function ProvisionalTag({ children = "Nome provisório" }: { children?: string }) {
  return <span className="inline-flex h-6 items-center rounded-full border border-dashed border-graphite-300 px-2.5 font-body text-xs font-semibold text-graphite-600">{children}</span>;
}

// Ilustração neutra da placa: a imagem definitiva de cada modelo ainda será confirmada (sem formato, cor ou material).
export function PlateArt({ number, size = "md" }: { number: 1 | 2 | 3; size?: "sm" | "md" | "lg" }) {
  // Miniatura (listas): só a placa, sem o palco.
  if (size === "sm") return (
    <div aria-hidden="true" className="flex aspect-square items-center justify-center rounded-[0.9rem] bg-cobalt-50">
      <span className="flex h-[70%] w-[54%] flex-col justify-between rounded-[0.45rem] bg-ink p-1 text-paper">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="size-2.5"><path d="M8 9.5a3.5 3.5 0 0 1 0 5" /><path d="M12 7a7 7 0 0 1 0 10" /></svg>
        <span className="font-display text-[0.625rem] leading-none font-bold">{number}</span>
      </span>
    </div>
  );
  return (
    <div aria-hidden="true" className={cx("relative isolate flex items-center justify-center overflow-hidden rounded-panel bg-[radial-gradient(120%_90%_at_30%_15%,var(--color-cobalt-50),var(--color-paper)_60%)]",
      size === "lg" ? "aspect-[1/1] max-h-[26rem] w-full sm:aspect-[5/4] lg:aspect-[1/1]" : "aspect-[5/4]")}>
      <span className={cx("absolute rounded-full border border-graphite-200", size === "lg" ? "size-[78%]" : "size-[86%]")} />
      <span className={cx("absolute rounded-full border border-dashed border-graphite-200", size === "lg" ? "size-[56%]" : "size-[62%]")} />
      <div className={cx("relative flex flex-col justify-between rounded-[1.25rem] bg-ink text-paper shadow-overlay transition-transform duration-300 ease-out-soft group-hover:-translate-y-1 group-hover:rotate-[-2deg]",
        size === "lg" ? "h-[46%] w-[36%] p-4" : "h-[58%] w-[34%] p-3")}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" className="size-6">
          <path d="M6.5 9.5a3.5 3.5 0 0 1 0 5" /><path d="M10 7a7 7 0 0 1 0 10" /><path d="M13.5 4.5a10.5 10.5 0 0 1 0 15" />
        </svg>
        <span className="font-display text-lg font-bold tracking-tight">{number}</span>
      </div>
      <span className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-white/80 px-2.5 py-0.5 font-body text-[0.6875rem] font-semibold text-graphite-600 backdrop-blur">Imagem a confirmar</span>
    </div>
  );
}

export function QuantityStepper({ value, max, onChange, label, size = "md" }: { value: number; max: number; onChange: (value: number) => void; label: string; size?: "sm" | "md" }) {
  const button = cx(focusRing, "flex items-center justify-center rounded-full text-ink transition-[background-color,transform] duration-150 hover:bg-graphite-100 active:scale-90 disabled:cursor-not-allowed disabled:opacity-30 disabled:active:scale-100",
    size === "sm" ? "size-8" : "size-10");
  return (
    <div role="group" aria-label={label} className="inline-flex items-center gap-1 rounded-full border border-graphite-200 bg-white p-1">
      <button type="button" className={button} onClick={() => onChange(value - 1)} disabled={value <= 0} aria-label="Diminuir"><span aria-hidden="true" className="text-lg leading-none">−</span></button>
      <output aria-live="polite" className={cx("text-center font-display font-bold text-ink tabular-nums", size === "sm" ? "w-6 text-aux" : "w-8 text-body")}>{value}</output>
      <button type="button" className={button} onClick={() => onChange(value + 1)} disabled={value >= max} aria-label="Aumentar"><Icon name="plus" className="size-4" /></button>
    </div>
  );
}

// Escada de preços da política: destaca a faixa em que o pedido está (somando os três modelos).
export function PriceLadder({ quantity, compact = false }: { quantity: number; compact?: boolean }) {
  const current = priceOrder(Math.min(quantity, MAX_PLATES_PER_ORDER)).tier;
  const steps = [
    { id: "single", title: "1ª placa", cents: BASE_PRICE_CENTS, note: "Preço-base de qualquer modelo" },
    ...tiers.slice(1).map(tier => ({ id: tier.id, title: `Adicionais com ${tier.label}`, cents: tier.additionalCents!, note: tier.id === "tier3" ? "Vale para todas as adicionais, inclusive as que já tinham desconto menor" : "Cada placa a partir da 2ª" })),
  ];
  return (
    <ol className={cx("grid gap-2", compact ? "sm:grid-cols-3" : "md:grid-cols-3 md:gap-3")}>
      {steps.map((step, index) => {
        const active = current === step.id || (current === "tier3" && step.id === "single") || (current === "tier2" && step.id === "single");
        const highlight = current === step.id;
        return (
          <li key={step.id} className={cx("relative rounded-card border px-4 py-3.5 transition-[background-color,border-color,color] duration-300 ease-out-soft",
            highlight ? "border-ink bg-ink text-paper" : active ? "border-graphite-300 bg-white" : "border-graphite-200 bg-white")}>
            <p className={cx("font-body text-xs font-semibold", highlight ? "text-graphite-300" : "text-graphite-600")}>{step.title}</p>
            <p className="mt-1 font-display text-[1.375rem] leading-none font-bold tracking-[-0.03em] tabular-nums">{formatBRL(step.cents)}</p>
            {!compact && <p className={cx("mt-1.5 font-body text-xs", highlight ? "text-graphite-300" : "text-graphite-600")}>{step.note}</p>}
            {index > 0 && <span aria-hidden="true" className="absolute top-1/2 -left-2 hidden size-3 -translate-y-1/2 rotate-45 border-t border-r border-graphite-300 bg-paper md:block" />}
          </li>
        );
      })}
    </ol>
  );
}

export function TierHint({ quantity }: { quantity: number }) {
  const next = nextTier(quantity);
  if (quantity === 0) return null;
  if (!next) return <p className="font-body text-xs font-semibold text-success-700">Faixa máxima: todas as adicionais a {formatBRL(priceOrder(Math.min(quantity, MAX_PLATES_PER_ORDER)).additionalCents ?? 0)}.</p>;
  return <p className="font-body text-xs text-graphite-600">Com mais <span className="font-semibold text-ink">{next.missing} {next.missing === 1 ? "placa" : "placas"}</span> no pedido, as adicionais passam a <span className="font-semibold text-ink">{formatBRL(next.unitCents)}</span>.</p>;
}

// Navegação interna da Loja: Catálogo, Meus pedidos e o resumo com a quantidade escolhida (só dentro da Loja).
export function StoreNav() {
  const pathname = usePathname();
  const { quantity } = useStore();
  const link = (href: string, active: boolean) => cx(focusRing, "relative inline-flex min-h-10 items-center gap-2 rounded-full px-2.5 font-body text-aux font-semibold transition-colors duration-150 sm:px-3.5",
    active ? "text-ink after:absolute after:inset-x-3.5 after:-bottom-[0.6rem] after:h-0.5 after:rounded-full after:bg-cobalt-500" : "text-graphite-600 hover:text-ink");
  const catalog = pathname === "/app/nfc/loja" || /^\/app\/nfc\/loja\/modelo-/.test(pathname);
  return (
    <nav aria-label="Loja" className="mt-8 flex items-center justify-between gap-3 border-b border-graphite-200 pb-2">
      <div className="flex items-center gap-1">
        <Link href="/app/nfc/loja" prefetch={false} aria-current={catalog ? "page" : undefined} className={link("/app/nfc/loja", catalog)}>Catálogo</Link>
        <Link href="/app/nfc/loja/pedidos" prefetch={false} aria-current={pathname.startsWith("/app/nfc/loja/pedidos") ? "page" : undefined} className={link("", pathname.startsWith("/app/nfc/loja/pedidos"))}>Meus pedidos</Link>
      </div>
      <Link href="/app/nfc/loja/resumo" prefetch={false} aria-current={pathname === "/app/nfc/loja/resumo" ? "page" : undefined}
        className={cx(focusRing, "inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full border px-3 font-body text-aux font-semibold transition-[background-color,border-color,color,transform] duration-200 active:scale-[0.97]",
          quantity > 0 ? "border-ink bg-ink text-paper hover:bg-graphite-900" : "border-graphite-200 bg-white text-graphite-700 hover:border-graphite-300")}>
        {/* Em telas muito estreitas, só o número fica visível (o nome continua para leitores de tela). */}
        <span className="max-[359px]:sr-only">Resumo</span>
        <span className={cx("inline-flex min-w-6 items-center justify-center rounded-full px-1.5 text-xs tabular-nums transition-transform duration-200", quantity > 0 ? "bg-paper text-ink" : "bg-graphite-100 text-graphite-600")}
          key={quantity}>{quantity}</span>
        <span className="sr-only">{quantity === 1 ? "placa escolhida" : "placas escolhidas"}</span>
      </Link>
    </nav>
  );
}

// Barra fixa no celular quando há placas escolhidas (só nas páginas da Loja, nunca no resumo).
export function MobileSummaryBar() {
  const pathname = usePathname();
  const { quantity } = useStore();
  const price = priceOrder(Math.min(quantity, MAX_PLATES_PER_ORDER));
  if (quantity === 0 || pathname === "/app/nfc/loja/resumo" || pathname.startsWith("/app/nfc/loja/pedidos")) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-20 border-t border-graphite-200 bg-white/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur motion-safe:animate-fade-in md:hidden">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
        <p className="font-body text-xs text-graphite-600"><span className="block font-display text-body font-bold text-ink tabular-nums">{formatBRL(price.totalCents ?? 0)}</span>{quantity} {quantity === 1 ? "placa" : "placas"}, sem frete</p>
        <Link href="/app/nfc/loja/resumo" prefetch={false} className={cx(focusRing, "inline-flex min-h-11 items-center gap-2 rounded-full bg-ink px-5 font-body text-aux font-semibold text-paper active:scale-[0.97]")}>
          Ver resumo<Icon name="arrowRight" className="size-4" />
        </Link>
      </div>
    </div>
  );
}
