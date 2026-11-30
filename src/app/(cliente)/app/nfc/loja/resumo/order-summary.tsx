"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { cx, focusRing } from "@/components/ui/cx";
import { fieldClass } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { SimulatedTag } from "@/components/ui/simulated";
import { formatCep, maxForModel, normalizeCep, PREPARATION_DAYS, simulateShipping, storeModels, type ShippingOption } from "@/lib/nfc/store/catalog";
import { BASE_PRICE_CENTS, MAX_PLATES_PER_ORDER, formatBRL, priceOrder } from "@/lib/nfc/store/pricing";
import { PlateArt, QuantityStepper, TierHint } from "../parts";
import { useStore } from "../store-state";

// Resumo da compra. Política comercial real; frete SIMULADO por CEP; pagamento NÃO existe (Pix/cartão e link pelo
// WhatsApp com validade de 24 h estão só planejados). "Concluir" grava um pedido de DEMONSTRAÇÃO nesta aba.
export function OrderSummary({ units, whatsapp }: { units: { id: string; name: string }[]; whatsapp: string | null }) {
  const router = useRouter();
  const { cart, quantity, setQuantity, placeDemoOrder } = useStore();
  const [cep, setCep] = useState("");
  const [touched, setTouched] = useState(false);
  const [shippingId, setShippingId] = useState<ShippingOption["id"]>("economico");
  const [unitHint, setUnitHint] = useState("");
  const cepId = useId();
  const unitId = useId();
  const price = priceOrder(Math.min(quantity, MAX_PLATES_PER_ORDER));
  const options = simulateShipping(cep, quantity);
  const shipping = options?.find(option => option.id === shippingId) ?? null;
  const cepError = touched && normalizeCep(cep).length > 0 && !options;
  const items = storeModels.filter(model => (cart[model.id] ?? 0) > 0);

  if (quantity === 0) return (
    <div className="flex flex-col items-center rounded-panel border border-dashed border-graphite-300 px-6 py-14 text-center">
      <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-card bg-ink text-paper"><Icon name="plate" className="size-6" /></span>
      <h2 className="mt-5 font-display text-h3 font-semibold text-ink">Nenhuma placa escolhida</h2>
      <p className="mt-2 max-w-sm font-body text-aux text-graphite-600">Escolha os modelos e as quantidades no catálogo. O resumo mostra o preço por faixa e o frete antes de concluir.</p>
      <Link href="/app/nfc/loja" prefetch={false} className={cx(focusRing, "mt-6 inline-flex min-h-11 items-center gap-2 rounded-full bg-ink px-5 font-body text-aux font-semibold text-paper active:scale-[0.97]")}>Ver catálogo<Icon name="arrowRight" className="size-4" /></Link>
    </div>
  );

  const conclude = () => {
    if (!shipping) { setTouched(true); return; }
    const id = placeDemoOrder({ items: cart, shippingCents: shipping.cents, shippingLabel: shipping.label, unitHint: units.find(unit => unit.id === unitHint)?.name ?? null });
    router.push(`/app/nfc/loja/pedidos/${id}`);
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_24rem] lg:gap-10 [&>*]:min-w-0">
      <div className="grid gap-8">
        <section aria-labelledby="itens-titulo">
          <h2 id="itens-titulo" className="font-display text-h3 font-semibold text-ink">Placas escolhidas</h2>
          <ul className="mt-4 divide-y divide-graphite-200 rounded-panel border border-graphite-200 bg-white px-4 sm:px-5">
            {items.map(model => (
              <li key={model.id} className="flex flex-wrap items-center gap-4 py-4">
                <div className="w-16 shrink-0"><PlateArt number={model.number} size="sm" /></div>
                <div className="min-w-0 flex-1">
                  <Link href={`/app/nfc/loja/${model.id}`} prefetch={false} className={cx(focusRing, "rounded-md font-body text-aux font-semibold text-ink hover:underline")}>{model.name}</Link>
                  <p className="font-body text-xs text-graphite-600">Nome provisório</p>
                </div>
                <QuantityStepper size="sm" label={`Quantidade do ${model.name}`} value={cart[model.id] ?? 0} max={maxForModel(cart, model.id)} onChange={value => setQuantity(model.id, value)} />
                <button type="button" onClick={() => setQuantity(model.id, 0)} className={cx(focusRing, "rounded-md font-body text-xs font-semibold text-graphite-600 hover:text-danger-700")}>Remover<span className="sr-only"> {model.name}</span></button>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <TierHint quantity={quantity} />
            <Link href="/app/nfc/loja" prefetch={false} className={cx(focusRing, "rounded-md font-body text-xs font-semibold text-cobalt-600 hover:underline")}>Adicionar outro modelo</Link>
          </div>
          {quantity >= MAX_PLATES_PER_ORDER && (
            <p className="mt-3 rounded-field border border-graphite-200 bg-white px-4 py-3 font-body text-xs text-graphite-700">
              Você chegou ao máximo de {MAX_PLATES_PER_ORDER} placas por pedido. Para mais, o atendimento especial mantém as mesmas condições{whatsapp ? <>: <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="font-semibold text-cobalt-600 underline">falar no WhatsApp</a>.</> : "."}
            </p>
          )}
        </section>

        <section aria-labelledby="entrega-titulo" className="rounded-panel border border-graphite-200 bg-white p-5 sm:p-6">
          <div className="flex items-center gap-2"><h2 id="entrega-titulo" className="font-display text-h3 font-semibold text-ink">Entrega</h2><SimulatedTag /></div>
          <div className="mt-4 grid gap-4 sm:grid-cols-[12rem_1fr] sm:items-start">
            <div>
              <label htmlFor={cepId} className="font-body text-aux font-semibold text-ink">CEP</label>
              <input id={cepId} inputMode="numeric" autoComplete="postal-code" placeholder="00000-000" value={formatCep(normalizeCep(cep))}
                onChange={event => setCep(event.target.value)} onBlur={() => setTouched(true)} aria-invalid={cepError || undefined} aria-describedby={`${cepId}-hint`}
                className={cx(fieldClass, "mt-1.5 tabular-nums")} />
              <p id={`${cepId}-hint`} className={cx("mt-1.5 font-body text-xs", cepError ? "text-danger-700" : "text-graphite-600")}>{cepError ? "Confira o CEP: são 8 números." : "O frete é calculado antes do pagamento."}</p>
            </div>
            {options ? (
              <fieldset className="grid gap-2">
                <legend className="sr-only">Forma de envio (simulada)</legend>
                {options.map(option => (
                  <label key={option.id} className={cx("flex cursor-pointer items-center gap-3 rounded-field border px-4 py-3 transition-[border-color,background-color] duration-150",
                    shippingId === option.id ? "border-ink bg-paper" : "border-graphite-200 hover:border-graphite-300")}>
                    <input type="radio" name="frete" value={option.id} checked={shippingId === option.id} onChange={() => setShippingId(option.id)} className="size-4 accent-ink" />
                    <span className="min-w-0 flex-1 font-body text-aux"><span className="font-semibold text-ink">{option.label}</span><span className="block text-xs text-graphite-600">Transporte em {option.minDays} a {option.maxDays} dias úteis</span></span>
                    <span className="font-body text-aux font-semibold text-ink tabular-nums">{formatBRL(option.cents)}</span>
                  </label>
                ))}
              </fieldset>
            ) : (
              <p className="rounded-field bg-paper px-4 py-3 font-body text-xs text-graphite-600 sm:mt-6">Digite o CEP para ver as opções de envio (valores fictícios).</p>
            )}
          </div>
          <p className="mt-4 flex gap-2 font-body text-xs text-graphite-600"><Icon name="clock" className="mt-px size-4 shrink-0 text-graphite-500" />Preparação e postagem: {PREPARATION_DAYS.min} a {PREPARATION_DAYS.max} dias úteis, antes do transporte.</p>

          <div className="mt-5 border-t border-graphite-100 pt-5">
            <label htmlFor={unitId} className="font-body text-aux font-semibold text-ink">Para qual unidade? <span className="font-normal text-graphite-600">(opcional)</span></label>
            <select id={unitId} value={unitHint} onChange={event => setUnitHint(event.target.value)} className={cx(fieldClass, "mt-1.5 sm:max-w-sm")} disabled={units.length === 0}>
              <option value="">{units.length === 0 ? "Nenhuma unidade cadastrada" : "Sem indicação"}</option>
              {units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
            </select>
            <p className="mt-1.5 font-body text-xs text-graphite-600">Só uma indicação para a equipe ADSCOM. A ligação da placa à unidade continua sendo feita depois, na ativação.</p>
          </div>
        </section>
      </div>

      <aside aria-labelledby="total-titulo" className="lg:sticky lg:top-24 lg:self-start">
        <div className="rounded-panel bg-ink p-5 text-paper sm:p-6">
          <h2 id="total-titulo" className="font-display text-h3 font-semibold">Resumo</h2>
          <dl className="mt-5 grid gap-2.5 font-body text-aux">
            <div className="flex justify-between gap-4"><dt className="text-graphite-300">1ª placa</dt><dd className="tabular-nums">{formatBRL(BASE_PRICE_CENTS)}</dd></div>
            {quantity > 1 && price.additionalCents !== null && (
              <div className="flex justify-between gap-4"><dt className="text-graphite-300">{quantity - 1} adicionais × {formatBRL(price.additionalCents)}</dt><dd className="tabular-nums">{formatBRL(price.additionalCents * (quantity - 1))}</dd></div>
            )}
            {price.status === "ok" && price.savingsCents > 0 && (
              // A economia já está nos preços das adicionais: informada, nunca subtraída de novo.
              <div className="flex justify-between gap-4 rounded-field bg-graphite-900 px-3 py-2 text-xs text-graphite-300"><dt>Economia por quantidade, já aplicada</dt><dd className="font-semibold text-paper tabular-nums">{formatBRL(price.savingsCents)}</dd></div>
            )}
            <div className="flex justify-between gap-4"><dt className="text-graphite-300">Frete <span className="text-xs">(simulado)</span></dt><dd className="tabular-nums">{shipping ? formatBRL(shipping.cents) : "Informe o CEP"}</dd></div>
          </dl>
          <div className="mt-5 flex items-end justify-between gap-4 border-t border-graphite-700 pt-5">
            <span className="font-body text-aux text-graphite-300">Total</span>
            <span key={(price.totalCents ?? 0) + (shipping?.cents ?? 0)} className="font-display text-[2rem] leading-none font-bold tracking-[-0.03em] tabular-nums motion-safe:animate-fade-in">
              {formatBRL((price.totalCents ?? 0) + (shipping?.cents ?? 0))}
            </span>
          </div>
          <p className="mt-1 text-right font-body text-xs text-graphite-300">{quantity} {quantity === 1 ? "placa" : "placas"}{shipping ? "" : ", sem frete"}</p>

          <div className="mt-6 grid gap-2 border-t border-graphite-700 pt-5 font-body text-xs text-graphite-300">
            <p className="font-semibold text-paper">Pagamento</p>
            <p className="flex items-center justify-between gap-3 rounded-field border border-dashed border-graphite-700 px-3 py-2.5">Pix ou cartão<span className="rounded-full bg-graphite-900 px-2 py-0.5 font-semibold text-graphite-300">Em breve</span></p>
            <p className="rounded-field border border-dashed border-graphite-700 px-3 py-2.5">Ou pelo WhatsApp: a ADSCOM envia um link de pagamento válido por 24 horas.</p>
          </div>

          <button type="button" onClick={conclude}
            className={cx(focusRing, "mt-6 flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-paper font-body text-aux font-semibold text-ink transition-[background-color,transform] duration-150 hover:bg-white active:scale-[0.98]")}>
            Concluir pedido de demonstração
          </button>
          <p className="mt-2 text-center font-body text-xs text-graphite-300">{shipping ? "Nada é cobrado nem gravado: o pedido fica só nesta aba." : "Informe o CEP para concluir."}</p>
        </div>
      </aside>
    </div>
  );
}
