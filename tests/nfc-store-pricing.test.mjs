import assert from "node:assert/strict";
import { test } from "node:test";
import { BASE_PRICE_CENTS, formatBRL, MAX_PLATES_PER_ORDER, priceOrder, nextTier, tiers, TIER2_PRICE_CENTS, TIER3_PRICE_CENTS } from "../src/lib/nfc/store/pricing.ts";

// Política vigente desde 01/12/2026: base R$ 147,98; 10% a partir de 2 placas; 20% a partir de 5; máximo de 20 por pedido.
test("Política: 1 placa custa R$ 147,98", () => {
  const order = priceOrder(1);
  assert.equal(BASE_PRICE_CENTS, 14798);
  assert.deepEqual(order.unitPrices, [14798]);
  assert.equal(order.totalCents, 14798);
  assert.equal(order.tier, "single");
});

test("Política: de 2 a 4 placas, adicionais com 10% de desconto (R$ 133,18)", () => {
  assert.equal(TIER2_PRICE_CENTS, 13318);
  assert.deepEqual(priceOrder(2).unitPrices, [14798, 13318]);
  assert.equal(priceOrder(4).totalCents, 14798 + 3 * 13318);
  assert.equal(priceOrder(2).tier, "tier2");
  assert.equal(priceOrder(4).tier, "tier2");
});

test("Política: de 5 a 20, TODAS as adicionais com 20% de desconto (R$ 118,38), inclusive as anteriores", () => {
  assert.equal(TIER3_PRICE_CENTS, 11838);
  assert.deepEqual(priceOrder(5).unitPrices, [14798, 11838, 11838, 11838, 11838]);
  assert.equal(priceOrder(5).totalCents, 14798 + 4 * 11838);
  assert.equal(priceOrder(20).totalCents, 14798 + 19 * 11838);
  assert.equal(priceOrder(5).tier, "tier3");
  assert.equal(priceOrder(20).tier, "tier3");
});

test("Política: os valores das faixas derivam do preço-base e dos percentuais, arredondados ao centavo", () => {
  assert.equal(TIER2_PRICE_CENTS, Math.round(BASE_PRICE_CENTS * 0.9));
  assert.equal(TIER3_PRICE_CENTS, Math.round(BASE_PRICE_CENTS * 0.8));
  assert.deepEqual(tiers.map(tier => [tier.from, tier.to, tier.label]), [[1, 1, "1 placa"], [2, 4, "2 a 4 placas"], [5, 20, "5 a 20 placas"]]);
});

test("Política: economia é a diferença para o preço-base em todas as placas", () => {
  assert.equal(priceOrder(1).savingsCents, 0);
  assert.equal(priceOrder(4).savingsCents, 3 * (14798 - 13318));
  assert.equal(priceOrder(5).savingsCents, 4 * (14798 - 11838));
});

test("Política: máximo de 20 por pedido; acima disso o pedido vai para o atendimento especial", () => {
  assert.equal(MAX_PLATES_PER_ORDER, 20);
  assert.equal(priceOrder(21).status, "special");
  assert.equal(priceOrder(21).totalCents, null);
  assert.equal(priceOrder(0).status, "empty");
  assert.throws(() => priceOrder(1.5));
});

test("Faixas: quanto falta para a próxima faixa", () => {
  assert.deepEqual(nextTier(1), { missing: 1, unitCents: 13318 });
  assert.deepEqual(nextTier(2), { missing: 3, unitCents: 11838 });
  assert.deepEqual(nextTier(4), { missing: 1, unitCents: 11838 });
  assert.equal(nextTier(5), null);
  assert.equal(nextTier(20), null);
});

test("Formato em reais", () => {
  assert.equal(formatBRL(14798).replace(/\s/g, " "), "R$ 147,98");
  assert.equal(formatBRL(226760).replace(/\s/g, " "), "R$ 2.267,60");
});
