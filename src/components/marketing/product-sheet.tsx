import type { ReactNode } from "react";
import { BASE_PRICE_CENTS, MAX_PLATES_PER_ORDER, TIER2_DISCOUNT_PERCENT, TIER2_FROM, TIER3_DISCOUNT_PERCENT, TIER3_FROM, formatBRL, priceOrder } from "@/lib/nfc/store/pricing";

// Ficha do produto (V5, Alternativa A): as mesmas seis informações, em três grupos.
// Valores ainda não definidos aparecem como pílula neutra tracejada, legível como texto (não só por cor).

function ToBeDefined({ children }: { children: string }) {
  return (
    <span className="inline-flex items-center rounded-full border border-dashed border-graphite-500 px-2.5 py-0.5 text-aux font-semibold text-graphite-700">
      {children}
    </span>
  );
}

const groups: { title: string; rows: [string, ReactNode][] }[] = [
  {
    title: "Na placa",
    rows: [
      ["Leitura", "NFC (aproximação) e QR Code (câmera)"],
      ["Medidas", <ToBeDefined key="m">A definir</ToBeDefined>],
    ],
  },
  {
    title: "No digital",
    rows: [
      ["Destino", "Menu Digital ou um link direto HTTPS"],
      ["Gestão", "Painel ADSCOM com acesso da sua empresa"],
    ],
  },
  {
    title: "Condições",
    rows: [
      ["Valor", <span key="v" className="font-semibold text-ink">{formatBRL(BASE_PRICE_CENTS)} por placa</span>],
      ["Quantidade", `${TIER2_DISCOUNT_PERCENT}% de desconto nas adicionais a partir de ${TIER2_FROM} placas e ${TIER3_DISCOUNT_PERCENT}% a partir de ${TIER3_FROM}, até ${MAX_PLATES_PER_ORDER} por pedido. A partir de ${TIER3_FROM} placas, ${formatBRL(priceOrder(TIER3_FROM).additionalCents ?? 0)} cada adicional. Valores sem frete.`],
      ["Mensalidade", (
        <span key="s" className="inline-flex items-center gap-2 font-semibold text-ink">
          <span aria-hidden="true" className="size-2 rounded-full bg-lime ring-2 ring-ink" />Não há
        </span>
      )],
    ],
  },
];

export function ProductSheet() {
  return (
    <div className="space-y-5 sm:space-y-6 lg:space-y-7">
      {groups.map(group => (
        <div key={group.title}>
          <h3 className="font-display text-base font-semibold text-ink">{group.title}</h3>
          <dl className="mt-2 border-t border-graphite-200 sm:mt-2.5">
            {group.rows.map(([term, value]) => (
              <div key={term} className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-4 border-b border-graphite-200 py-3 text-body sm:py-3.5 sm:grid-cols-[7.5rem_minmax(0,1fr)]">
                <dt className="font-semibold">{term}</dt>
                <dd className="text-graphite-600">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </div>
  );
}
