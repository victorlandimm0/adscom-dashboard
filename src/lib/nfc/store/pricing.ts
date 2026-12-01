// Política comercial da Loja ADSCOM NFC (aprovada fora do repositório; valores atualizados pelo usuário em 01/12/2026).
// Fonte ÚNICA dos valores na interface (e da página comercial). Centavos inteiros; cada placa já vem arredondada individualmente.
// - Preço-base de qualquer um dos três modelos: R$ 147,98. A primeira placa do pedido sempre custa o preço-base.
// - 2 a 4 placas no pedido: cada adicional com 10% de desconto = R$ 133,18 (147,98 x 0,90 = 133,182).
// - 5 a 20 placas: TODAS as adicionais com 20% de desconto = R$ 118,38 (147,98 x 0,80 = 118,384); a faixa vale
//   retroativamente para as adicionais anteriores.
// - A faixa depende da quantidade TOTAL do pedido, somando os três modelos.
// - Máximo de 20 por pedido; acima disso, atendimento especial pelo WhatsApp com as mesmas condições.
// - Valores sem frete. O ADSCOM NFC inclui o Menu Digital Inteligente, sem mensalidade.

export const BASE_PRICE_CENTS = 14_798;
export const TIER2_DISCOUNT_PERCENT = 10;
export const TIER3_DISCOUNT_PERCENT = 20;
export const TIER2_FROM = 2;
export const TIER3_FROM = 5;
export const MAX_PLATES_PER_ORDER = 20;
// Arredondamento ao centavo mais próximo, em inteiros (sem ponto flutuante).
const discounted = (percent: number) => Math.round((BASE_PRICE_CENTS * (100 - percent)) / 100);
export const TIER2_PRICE_CENTS = discounted(TIER2_DISCOUNT_PERCENT);
export const TIER3_PRICE_CENTS = discounted(TIER3_DISCOUNT_PERCENT);

export type PriceTier = "single" | "tier2" | "tier3";
export const tiers: { id: PriceTier; from: number; to: number; additionalCents: number | null; label: string }[] = [
  { id: "single", from: 1, to: 1, additionalCents: null, label: "1 placa" },
  { id: "tier2", from: TIER2_FROM, to: TIER3_FROM - 1, additionalCents: TIER2_PRICE_CENTS, label: `${TIER2_FROM} a ${TIER3_FROM - 1} placas` },
  { id: "tier3", from: TIER3_FROM, to: MAX_PLATES_PER_ORDER, additionalCents: TIER3_PRICE_CENTS, label: `${TIER3_FROM} a ${MAX_PLATES_PER_ORDER} placas` },
];

export type OrderPrice =
  | { status: "empty"; quantity: 0; tier: null; unitPrices: []; totalCents: 0; savingsCents: 0; additionalCents: null }
  | { status: "ok"; quantity: number; tier: PriceTier; unitPrices: number[]; totalCents: number; savingsCents: number; additionalCents: number | null }
  | { status: "special"; quantity: number; tier: null; unitPrices: []; totalCents: null; savingsCents: null; additionalCents: null };

export function additionalPriceFor(quantity: number): number | null {
  if (quantity <= 1) return null;
  return quantity < TIER3_FROM ? TIER2_PRICE_CENTS : TIER3_PRICE_CENTS;
}

export function priceOrder(quantity: number): OrderPrice {
  if (!Number.isInteger(quantity) || quantity < 0) throw new Error("Quantidade inválida");
  if (quantity === 0) return { status: "empty", quantity: 0, tier: null, unitPrices: [], totalCents: 0, savingsCents: 0, additionalCents: null };
  if (quantity > MAX_PLATES_PER_ORDER) return { status: "special", quantity, tier: null, unitPrices: [], totalCents: null, savingsCents: null, additionalCents: null };
  const additional = additionalPriceFor(quantity);
  const unitPrices = [BASE_PRICE_CENTS, ...Array.from({ length: quantity - 1 }, () => additional as number)];
  const totalCents = unitPrices.reduce((sum, price) => sum + price, 0);
  return {
    status: "ok", quantity, tier: quantity === 1 ? "single" : quantity < TIER3_FROM ? "tier2" : "tier3",
    unitPrices, totalCents, savingsCents: quantity * BASE_PRICE_CENTS - totalCents, additionalCents: additional,
  };
}

// Quantas placas faltam para a próxima faixa e o preço das adicionais nela (null na última faixa).
export function nextTier(quantity: number): { missing: number; unitCents: number } | null {
  if (quantity < TIER2_FROM) return { missing: TIER2_FROM - quantity, unitCents: TIER2_PRICE_CENTS };
  if (quantity < TIER3_FROM) return { missing: TIER3_FROM - quantity, unitCents: TIER3_PRICE_CENTS };
  return null;
}

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const formatBRL = (cents: number) => brl.format(cents / 100);
