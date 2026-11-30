import assert from "node:assert/strict";
import { test } from "node:test";
import { cartQuantity, fictitiousOrders, maxForModel, orderTotals, simulateShipping, storeModels, formatCep, normalizeCep } from "../src/lib/nfc/store/catalog.ts";
import { priceOrder } from "../src/lib/nfc/store/pricing.ts";

test("Catálogo: três modelos, sem especificações inventadas", () => {
  assert.deepEqual(storeModels.map(model => model.name), ["Modelo 1", "Modelo 2", "Modelo 3"]);
  for (const model of storeModels) assert.deepEqual(Object.keys(model).sort(), ["id", "name", "number", "simulatedStock"]);
});

test("Limite: a faixa e o máximo somam os três modelos; o estoque simulado limita cada modelo", () => {
  const cart = { "modelo-1": 15, "modelo-3": 3 };
  assert.equal(cartQuantity(cart), 18);
  assert.equal(maxForModel(cart, "modelo-2"), 2);
  assert.equal(maxForModel(cart, "modelo-1"), 17);
  assert.equal(maxForModel({}, "modelo-2"), 6);
});

test("Frete simulado: exige CEP de 8 dígitos e é determinístico", () => {
  assert.equal(simulateShipping("8000", 1), null);
  assert.equal(simulateShipping("00000000", 1), null);
  assert.deepEqual(simulateShipping("80010-000", 3), simulateShipping("80010000", 3));
  const options = simulateShipping("01310-100", 1);
  assert.equal(options.length, 2);
  assert.ok(options[0].cents < options[1].cents && options[1].maxDays <= options[0].maxDays);
  assert.equal(formatCep(normalizeCep("01310100")), "01310-100");
});

test("Pedidos fictícios: total = placas pela política + frete", () => {
  for (const order of fictitiousOrders) {
    const totals = orderTotals(order);
    assert.equal(totals.platesCents, priceOrder(totals.quantity).totalCents);
    assert.equal(totals.totalCents, totals.platesCents + order.shippingCents);
  }
});
