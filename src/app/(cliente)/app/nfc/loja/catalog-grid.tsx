"use client";

import Link from "next/link";
import { useState } from "react";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icons";
import { SimulatedTag } from "@/components/ui/simulated";
import { maxForModel, stockLabel, storeModels } from "@/lib/nfc/store/catalog";
import { BASE_PRICE_CENTS, formatBRL } from "@/lib/nfc/store/pricing";
import { PlateArt, ProvisionalTag } from "./parts";
import { useStore } from "./store-state";

// Grade dos três modelos. "Adicionar" coloca 1 placa no resumo; o detalhe do modelo escolhe a quantidade.
export function CatalogGrid() {
  const { cart, add } = useStore();
  const [justAdded, setJustAdded] = useState<string | null>(null);
  return (
    <section aria-labelledby="modelos-titulo">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="modelos-titulo" className="font-display text-h3 font-semibold text-ink">Modelos</h2>
        <p className="font-body text-xs text-graphite-600">Nomes e imagens definitivos a confirmar.</p>
      </div>
      <ul className="mt-4 grid gap-4 md:grid-cols-3">
        {storeModels.map(model => {
          const inCart = cart[model.id] ?? 0;
          const canAdd = maxForModel(cart, model.id) > inCart;
          return (
            <li key={model.id} className="group flex flex-col rounded-panel border border-graphite-200 bg-white p-3 transition-[box-shadow,transform,border-color] duration-300 ease-out-soft hover:-translate-y-0.5 hover:border-graphite-300 hover:shadow-card">
              <Link href={`/app/nfc/loja/${model.id}`} prefetch={false} className={cx(focusRing, "rounded-[1.25rem]")} aria-label={`Ver ${model.name}`}>
                <PlateArt number={model.number} />
              </Link>
              <div className="flex flex-1 flex-col px-2 pt-4 pb-2">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-display text-h3 font-semibold text-ink">{model.name}</h3>
                    <div className="mt-1.5"><ProvisionalTag /></div>
                  </div>
                  <p className="text-right">
                    <span className="block font-display text-[1.25rem] font-bold text-ink tabular-nums">{formatBRL(BASE_PRICE_CENTS)}</span>
                    <span className="font-body text-xs text-graphite-600">preço-base</span>
                  </p>
                </div>
                <p className="mt-4 flex items-center gap-2 font-body text-xs text-graphite-700">
                  <span aria-hidden="true" className={cx("size-1.5 rounded-full", model.simulatedStock <= 8 ? "bg-warning-700" : "bg-success-700")} />
                  {stockLabel(model.simulatedStock)}<SimulatedTag className="ml-auto" />
                </p>
                <div className="mt-5 flex items-center gap-2 border-t border-graphite-100 pt-4">
                  <Link href={`/app/nfc/loja/${model.id}`} prefetch={false}
                    className={cx(focusRing, "inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-full border border-graphite-300 px-4 font-body text-aux font-semibold text-ink transition-[border-color,transform] duration-150 hover:border-ink active:scale-[0.98]")}>
                    Ver modelo
                  </Link>
                  <button type="button" disabled={!canAdd}
                    onClick={() => { add(model.id, 1); setJustAdded(model.id); window.setTimeout(() => setJustAdded(current => current === model.id ? null : current), 1600); }}
                    className={cx(focusRing, "inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-full px-4 font-body text-aux font-semibold transition-[background-color,transform] duration-200 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40",
                      justAdded === model.id ? "bg-success-700 text-white" : "bg-ink text-paper hover:bg-graphite-900")}>
                    {justAdded === model.id ? <><Icon name="check" className="size-4" />Adicionada</> : <><Icon name="plus" className="size-4" />Adicionar</>}
                  </button>
                </div>
                <p aria-live="polite" className="mt-2 h-4 text-center font-body text-xs text-graphite-600">{inCart > 0 ? `${inCart} no resumo` : ""}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
