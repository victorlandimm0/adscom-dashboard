// Política comercial da Loja ADSCOM NFC (aprovada fora do repositório, informada pelo usuário em 27/11/2026).
// Fonte ÚNICA dos valores na interface. Centavos inteiros; cada placa já vem arredondada individualmente.
// - Preço-base de qualquer um dos três modelos: R$ 139,98. A primeira placa do pedido sempre custa o preço-base.
// - 2 a 3 placas no pedido: cada adicional a R$ 125,98.
// - 4 a 20 placas: TODAS as adicionais a R$ 111,98 (a faixa vale retroativamente para a 2ª e a 3ª).
// - A faixa depende da quantidade TOTAL do pedido, somando os três modelos.
// - Máximo de 20 por pedido; acima disso, atendimento especial pelo WhatsApp com as mesmas condições.
// - Valores sem frete. O ADSCOM NFC inclui o Menu Digital Inteligente, sem mensalidade.

export const BASE_PRICE_CENTS = 13_998;
export const TIER2_PRICE_CENTS = 12_598;
export const TIER3_PRICE_CENTS = 11_198;
export const MAX_PLATES_PER_ORDER = 20;

export type PriceTier = "single" | "tier2" | "tier3";
export const tiers: { id: PriceTier; from: number; to: number; additionalCents: number | null; label: string }[] = [
  { id: "single", from: 1, to: 1, additionalCents: null, label: "1 placa" },
  { id: "tier2", from: 2, to: 3, additionalCents: TIER2_PRICE_CENTS, label: "2 a 3 placas" },
  { id: "tier3", from: 4, to: MAX_PLATES_PER_ORDER, additionalCents: TIER3_PRICE_CENTS, label: `4 a ${MAX_PLATES_PER_ORDER} placas` },
];

export type OrderPrice =
  | { status: "empty"; quantity: 0; tier: null; unitPrices: []; totalCents: 0; savingsCents: 0; additionalCents: null }
  | { status: "ok"; quantity: number; tier: PriceTier; unitPrices: number[]; totalCents: number; savingsCents: number; additionalCents: number | null }
  | { status: "special"; quantity: number; tier: null; unitPrices: []; totalCents: null; savingsCents: null; additionalCents: null };

export function additionalPriceFor(quantity: number): number | null {
  if (quantity <= 1) return null;
  return quantity <= 3 ? TIER2_PRICE_CENTS : TIER3_PRICE_CENTS;
}

export function priceOrder(quantity: number): OrderPrice {
  if (!Number.isInteger(quantity) || quantity < 0) throw new Error("Quantidade inválida");
  if (quantity === 0) return { status: "empty", quantity: 0, tier: null, unitPrices: [], totalCents: 0, savingsCents: 0, additionalCents: null };
  if (quantity > MAX_PLATES_PER_ORDER) return { status: "special", quantity, tier: null, unitPrices: [], totalCents: null, savingsCents: null, additionalCents: null };
  const additional = additionalPriceFor(quantity);
  const unitPrices = [BASE_PRICE_CENTS, ...Array.from({ length: quantity - 1 }, () => additional as number)];
  const totalCents = unitPrices.reduce((sum, price) => sum + price, 0);
  return {
    status: "ok", quantity, tier: quantity === 1 ? "single" : quantity <= 3 ? "tier2" : "tier3",
    unitPrices, totalCents, savingsCents: quantity * BASE_PRICE_CENTS - totalCents, additionalCents: additional,
  };
}

// Quantas placas faltam para a próxima faixa e o preço das adicionais nela (null na última faixa).
export function nextTier(quantity: number): { missing: number; unitCents: number } | null {
  if (quantity < 2) return { missing: 2 - quantity, unitCents: TIER2_PRICE_CENTS };
  if (quantity < 4) return { missing: 4 - quantity, unitCents: TIER3_PRICE_CENTS };
  return null;
}

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const formatBRL = (cents: number) => brl.format(cents / 100);
