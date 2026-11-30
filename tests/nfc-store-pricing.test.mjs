import assert from "node:assert/strict";
import { test } from "node:test";
import { BASE_PRICE_CENTS, formatBRL, MAX_PLATES_PER_ORDER, priceOrder, nextTier } from "../src/lib/nfc/store/pricing.ts";

test("Política: 1 placa custa R$ 139,98", () => {
  const order = priceOrder(1);
  assert.equal(BASE_PRICE_CENTS, 13998);
  assert.deepEqual(order.unitPrices, [13998]);
  assert.equal(order.totalCents, 13998);
  assert.equal(order.tier, "single");
});

test("Política: 2 e 3 placas, adicionais a R$ 125,98", () => {
  assert.deepEqual(priceOrder(2).unitPrices, [13998, 12598]);
  assert.equal(priceOrder(3).totalCents, 13998 + 2 * 12598);
  assert.equal(priceOrder(3).tier, "tier2");
});

test("Política: de 4 a 20, TODAS as adicionais a R$ 111,98 (retroativo à 2ª e à 3ª)", () => {
  assert.deepEqual(priceOrder(4).unitPrices, [13998, 11198, 11198, 11198]);
  assert.equal(priceOrder(4).totalCents, 13998 + 3 * 11198);
  assert.equal(priceOrder(20).totalCents, 13998 + 19 * 11198);
  assert.equal(priceOrder(20).tier, "tier3");
});

test("Política: economia é a diferença para o preço-base em todas as placas", () => {
  assert.equal(priceOrder(1).savingsCents, 0);
  assert.equal(priceOrder(3).savingsCents, 2 * (13998 - 12598));
  assert.equal(priceOrder(4).savingsCents, 3 * (13998 - 11198));
});

test("Política: máximo de 20 por pedido; acima disso o pedido vai para o atendimento especial", () => {
  assert.equal(MAX_PLATES_PER_ORDER, 20);
  assert.equal(priceOrder(21).status, "special");
  assert.equal(priceOrder(21).totalCents, null);
  assert.equal(priceOrder(0).status, "empty");
  assert.throws(() => priceOrder(1.5));
});

test("Faixas: quanto falta para a próxima faixa", () => {
  assert.deepEqual(nextTier(1), { missing: 1, unitCents: 12598 });
  assert.deepEqual(nextTier(2), { missing: 2, unitCents: 11198 });
  assert.equal(nextTier(4), null);
});

test("Formato em reais", () => {
  assert.equal(formatBRL(13998).replace(/\s/g, " "), "R$ 139,98");
  assert.equal(formatBRL(226760).replace(/\s/g, " "), "R$ 2.267,60");
});
