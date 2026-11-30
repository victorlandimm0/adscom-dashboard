"use client";

import Link from "next/link";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icons";
import { SimulatedTag } from "@/components/ui/simulated";
import { cartQuantity, maxForModel, modelById, PREPARATION_DAYS, stockLabel, storeModels, type ModelId } from "@/lib/nfc/store/catalog";
import { BASE_PRICE_CENTS, MAX_PLATES_PER_ORDER, formatBRL, priceOrder } from "@/lib/nfc/store/pricing";
import { PlateArt, PriceLadder, ProvisionalTag, QuantityStepper, TierHint } from "../parts";
import { useStore } from "../store-state";

// Detalhe do modelo. Só fatos documentados: placa NFC com QR Code e Menu Digital Inteligente incluído, sem mensalidade.
// Material, medidas e acabamento ainda não foram confirmados e não aparecem.
export function ModelDetail({ modelId }: { modelId: ModelId }) {
  const model = modelById(modelId);
  const { cart, setQuantity } = useStore();
  const inCart = cart[modelId] ?? 0;
  const total = cartQuantity(cart);
  const price = priceOrder(Math.min(total, MAX_PLATES_PER_ORDER));
  const max = maxForModel(cart, modelId);
  const others = storeModels.filter(item => item.id !== modelId);

  return (
    <div className="grid gap-12">
      <Link href="/app/nfc/loja" prefetch={false} className={cx(focusRing, "group -mt-2 inline-flex min-h-11 w-fit items-center gap-1.5 rounded-md font-body text-aux font-semibold text-graphite-600 hover:text-ink")}>
        <Icon name="arrowLeft" className="size-4 transition-transform duration-150 group-hover:-translate-x-0.5" />Catálogo
      </Link>

      <div className="-mt-8 grid gap-8 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-14 [&>*]:min-w-0">
        <div className="lg:sticky lg:top-24 lg:self-start">
          <PlateArt number={model.number} size="lg" />
        </div>

        <div>
          <div className="flex flex-wrap items-center gap-2"><ProvisionalTag /><SimulatedTag /></div>
          <h2 className="mt-3 font-display text-[2.25rem] leading-none font-bold tracking-[-0.045em] text-ink sm:text-[2.75rem]">{model.name}</h2>
          <p className="mt-4 flex items-baseline gap-2">
            <span className="font-display text-[1.75rem] font-bold tracking-[-0.03em] text-ink tabular-nums">{formatBRL(BASE_PRICE_CENTS)}</span>
            <span className="font-body text-aux text-graphite-600">a primeira placa do pedido, sem frete</span>
          </p>

          <ul className="mt-6 divide-y divide-graphite-200 border-y border-graphite-200 font-body text-aux text-graphite-700">
            <li className="flex gap-3 py-3"><Icon name="nfc" className="mt-0.5 size-4 shrink-0 text-cobalt-500" />Placa ADSCOM NFC com aproximação pelo celular e QR Code.</li>
            <li className="flex gap-3 py-3"><Icon name="menu" className="mt-0.5 size-4 shrink-0 text-cobalt-500" />Menu Digital Inteligente completo incluído, sem mensalidade, com os recursos que chegarem depois.</li>
            <li className="flex gap-3 py-3 text-graphite-600"><Icon name="info" className="mt-0.5 size-4 shrink-0 text-graphite-500" />Material, medidas e acabamento serão informados quando o modelo for confirmado.</li>
          </ul>

          <div className="mt-6 rounded-panel border border-graphite-200 bg-white p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="font-body text-aux font-semibold text-ink">Quantidade deste modelo</p>
                <p className="mt-0.5 flex items-center gap-2 font-body text-xs text-graphite-600">
                  <span aria-hidden="true" className={cx("size-1.5 rounded-full", model.simulatedStock <= 8 ? "bg-warning-700" : "bg-success-700")} />{stockLabel(model.simulatedStock)} (simulado)
                </p>
              </div>
              <QuantityStepper label={`Quantidade do ${model.name}`} value={inCart} max={max} onChange={value => setQuantity(modelId, value)} />
            </div>
            {inCart >= max && max > 0 && (
              <p className="mt-3 font-body text-xs text-graphite-600">
                {max < model.simulatedStock ? `Limite de ${MAX_PLATES_PER_ORDER} placas por pedido, somando os três modelos.` : "Você escolheu todo o estoque simulado deste modelo."}
              </p>
            )}

            <div className="mt-5 grid gap-3 border-t border-graphite-100 pt-5">
              <div className="flex items-end justify-between gap-4">
                <p className="font-body text-xs text-graphite-600">
                  Pedido com <span className="font-semibold text-ink tabular-nums">{total} {total === 1 ? "placa" : "placas"}</span>
                  {total > inCart && <> (somando {others.filter(item => cart[item.id]).map(item => item.name).join(" e ")})</>}
                </p>
                <p className="text-right">
                  <span key={price.totalCents ?? 0} className="block font-display text-[1.5rem] leading-none font-bold text-ink tabular-nums motion-safe:animate-fade-in">{formatBRL(price.totalCents ?? 0)}</span>
                  {price.status === "ok" && price.savingsCents > 0 && <span className="mt-1 block font-body text-xs font-semibold text-success-700 tabular-nums">Economia de {formatBRL(price.savingsCents)}</span>}
                </p>
              </div>
              <TierHint quantity={total} />
            </div>

            <Link href="/app/nfc/loja/resumo" prefetch={false} aria-disabled={total === 0}
              className={cx(focusRing, "mt-5 flex min-h-12 items-center justify-center gap-2 rounded-full font-body text-aux font-semibold transition-[background-color,transform] duration-150 active:scale-[0.98]",
                total === 0 ? "pointer-events-none bg-graphite-100 text-graphite-500" : "bg-ink text-paper hover:bg-graphite-900")}>
              Ver resumo da compra<Icon name="arrowRight" className="size-4" />
            </Link>
          </div>

          <p className="mt-4 flex gap-2 font-body text-xs leading-relaxed text-graphite-600">
            <Icon name="clock" className="mt-px size-4 shrink-0 text-graphite-500" />
            Preparação e postagem planejadas em {PREPARATION_DAYS.min} a {PREPARATION_DAYS.max} dias úteis. O transporte é calculado pelo CEP no resumo.
          </p>
        </div>
      </div>

      <section aria-labelledby="faixas-titulo">
        <h2 id="faixas-titulo" className="font-display text-h3 font-semibold text-ink">Preço por quantidade</h2>
        <p className="mt-1 mb-4 font-body text-aux text-graphite-600">A faixa considera o total do pedido, somando os três modelos.</p>
        <PriceLadder quantity={total} />
      </section>
    </div>
  );
}
