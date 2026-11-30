"use client";

import Link from "next/link";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icons";
import { fictitiousOrders, modelById, orderSteps, orderTotals, storeModels, type DemoOrder } from "@/lib/nfc/store/catalog";
import { BASE_PRICE_CENTS, formatBRL } from "@/lib/nfc/store/pricing";
import { PlateArt } from "../parts";
import { useStore } from "../store-state";

// Meus Pedidos: histórico unificado de pedidos FICTÍCIOS e dos pedidos de demonstração desta aba.
const dateFormat = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const formatDate = (iso: string) => dateFormat.format(new Date(`${iso}T12:00:00Z`));
const statusLabel = (order: DemoOrder) => orderSteps.find(step => step.id === order.status)!.label;
const statusTone = (order: DemoOrder) => order.status === "delivered" ? "bg-graphite-100 text-graphite-700" : order.status === "received" ? "bg-cobalt-50 text-cobalt-700" : "bg-ink text-paper";

function useAllOrders() {
  const { orders } = useStore();
  return [...orders, ...fictitiousOrders];
}

function OriginTag({ order }: { order: DemoOrder }) {
  return <span className="inline-flex h-6 items-center rounded-full border border-cobalt-100 bg-cobalt-50 px-2 font-body text-[0.6875rem] font-semibold text-cobalt-700">{order.source === "session" ? "Demonstração desta aba" : "Fictício"}</span>;
}

export function OrderList() {
  const orders = useAllOrders();
  return (
    <section aria-labelledby="pedidos-titulo">
      <h2 id="pedidos-titulo" className="font-display text-h3 font-semibold text-ink">Meus pedidos</h2>
      <p className="mt-1 font-body text-aux text-graphite-600">Todos os pedidos da empresa num só lugar. Nesta demonstração, os pedidos são fictícios.</p>
      <ul className="mt-5 grid gap-3">
        {orders.map(order => {
          const totals = orderTotals(order);
          return (
            <li key={order.id}>
              <Link href={`/app/nfc/loja/pedidos/${order.id}`} prefetch={false}
                className={cx(focusRing, "group grid items-center gap-4 rounded-panel border border-graphite-200 bg-white p-4 transition-[box-shadow,transform,border-color] duration-200 ease-out-soft hover:-translate-y-px hover:border-graphite-300 hover:shadow-card sm:grid-cols-[auto_minmax(0,1fr)_auto_auto] sm:p-5")}>
                <div className="flex -space-x-3">
                  {storeModels.filter(model => order.items[model.id]).map(model => <div key={model.id} className="w-12 rounded-[0.9rem] ring-2 ring-white"><PlateArt number={model.number} size="sm" /></div>)}
                </div>
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-body text-aux font-semibold text-ink">{order.id}<OriginTag order={order} /></p>
                  <p className="mt-0.5 font-body text-xs text-graphite-600">{formatDate(order.createdOn)}, {totals.quantity} {totals.quantity === 1 ? "placa" : "placas"}</p>
                </div>
                <span className={cx("inline-flex h-7 w-fit items-center rounded-full px-3 font-body text-xs font-semibold", statusTone(order))}>{statusLabel(order)}</span>
                <span className="flex items-center gap-3 font-display text-body font-bold text-ink tabular-nums">{formatBRL(totals.totalCents)}<Icon name="arrowRight" className="size-4 text-graphite-500 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-ink" /></span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function OrderDetail({ id }: { id: string }) {
  const order = useAllOrders().find(item => item.id === id);
  if (!order) return (
    <div className="rounded-panel border border-dashed border-graphite-300 px-6 py-12 text-center">
      <h2 className="font-display text-h3 font-semibold text-ink">Pedido não encontrado</h2>
      <p className="mt-2 font-body text-aux text-graphite-600">Pedidos de demonstração ficam só na aba em que foram feitos.</p>
      <Link href="/app/nfc/loja/pedidos" prefetch={false} className={cx(focusRing, "mt-5 inline-flex min-h-11 items-center rounded-full bg-ink px-5 font-body text-aux font-semibold text-paper")}>Ver meus pedidos</Link>
    </div>
  );
  const totals = orderTotals(order);
  const current = orderSteps.findIndex(step => step.id === order.status);
  const additional = totals.price.status === "ok" ? totals.price.additionalCents : null;
  return (
    <div className="grid gap-8">
      <Link href="/app/nfc/loja/pedidos" prefetch={false} className={cx(focusRing, "group -mt-2 inline-flex min-h-11 w-fit items-center gap-1.5 rounded-md font-body text-aux font-semibold text-graphite-600 hover:text-ink")}>
        <Icon name="arrowLeft" className="size-4 transition-transform duration-150 group-hover:-translate-x-0.5" />Meus pedidos
      </Link>
      <div className="-mt-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2"><OriginTag order={order} /></div>
          <h2 className="mt-2 font-display text-[2rem] leading-none font-bold tracking-[-0.04em] text-ink">{order.id}</h2>
          <p className="mt-2 font-body text-aux text-graphite-600">Feito em {formatDate(order.createdOn)}</p>
        </div>
        <span className={cx("inline-flex h-8 items-center rounded-full px-3.5 font-body text-aux font-semibold", statusTone(order))}>{statusLabel(order)}</span>
      </div>

      <section aria-labelledby="andamento-titulo" className="rounded-panel border border-graphite-200 bg-white p-5 sm:p-7">
        <h3 id="andamento-titulo" className="font-display text-body font-semibold text-ink">Andamento</h3>
        <ol className="mt-5 grid gap-4 sm:grid-cols-5 sm:gap-2">
          {orderSteps.map((step, index) => {
            const done = index <= current;
            return (
              <li key={step.id} className="relative flex gap-3 sm:flex-col sm:gap-2" aria-current={index === current ? "step" : undefined}>
                {index > 0 && <span aria-hidden="true" className={cx("absolute top-[-1rem] left-[0.6875rem] h-4 w-0.5 sm:top-[0.6875rem] sm:left-[calc(-100%+1rem)] sm:h-0.5 sm:w-[calc(100%-1rem)]", done ? "bg-ink" : "bg-graphite-200")} />}
                <span className={cx("relative z-[1] flex size-6 shrink-0 items-center justify-center rounded-full border-2", index === current ? "border-ink bg-ink text-paper ring-4 ring-cobalt-50" : done ? "border-ink bg-ink text-paper" : "border-graphite-200 bg-white")}>
                  {done && <Icon name="check" className="size-3.5" />}
                </span>
                <span className={cx("font-body text-aux", done ? "font-semibold text-ink" : "text-graphite-500")}>{step.label}
                  {step.id === "preparing" && <span className="block text-xs font-normal text-graphite-600">2 a 3 dias úteis</span>}
                </span>
              </li>
            );
          })}
        </ol>
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] [&>*]:min-w-0">
        <section aria-labelledby="itens-pedido" className="rounded-panel border border-graphite-200 bg-white px-5 py-2 sm:px-6">
          <h3 id="itens-pedido" className="sr-only">Placas do pedido</h3>
          <ul className="divide-y divide-graphite-100">
            {storeModels.filter(model => order.items[model.id]).map(model => (
              <li key={model.id} className="flex items-center gap-4 py-4">
                <div className="w-14 shrink-0"><PlateArt number={model.number} size="sm" /></div>
                <p className="min-w-0 flex-1 font-body text-aux font-semibold text-ink">{modelById(model.id).name}<span className="block text-xs font-normal text-graphite-600">Nome provisório</span></p>
                <p className="font-body text-aux text-graphite-700 tabular-nums">{order.items[model.id]} {order.items[model.id] === 1 ? "placa" : "placas"}</p>
              </li>
            ))}
          </ul>
          {order.unitHint && <p className="border-t border-graphite-100 py-4 font-body text-xs text-graphite-600">Unidade indicada: <span className="font-semibold text-ink">{order.unitHint}</span> (só indicação)</p>}
        </section>
        <aside className="rounded-panel border border-graphite-200 bg-white p-5 sm:p-6">
          <dl className="grid gap-2.5 font-body text-aux">
            <div className="flex justify-between gap-4"><dt className="text-graphite-600">1ª placa</dt><dd className="tabular-nums">{formatBRL(BASE_PRICE_CENTS)}</dd></div>
            {additional !== null && <div className="flex justify-between gap-4"><dt className="text-graphite-600">{totals.quantity - 1} adicionais × {formatBRL(additional)}</dt><dd className="tabular-nums">{formatBRL(additional * (totals.quantity - 1))}</dd></div>}
            <div className="flex justify-between gap-4"><dt className="text-graphite-600">Frete {order.shippingLabel} (simulado)</dt><dd className="tabular-nums">{formatBRL(order.shippingCents)}</dd></div>
          </dl>
          <div className="mt-4 flex items-end justify-between border-t border-graphite-200 pt-4">
            <span className="font-body text-aux text-graphite-600">Total</span>
            <span className="font-display text-[1.5rem] leading-none font-bold text-ink tabular-nums">{formatBRL(totals.totalCents)}</span>
          </div>
          <p className="mt-3 font-body text-xs text-graphite-600">Nenhum valor foi cobrado: pedido {order.source === "session" ? "de demonstração" : "fictício"}.</p>
        </aside>
      </div>
    </div>
  );
}
