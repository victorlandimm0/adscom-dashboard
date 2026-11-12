import assert from "node:assert/strict";
import test from "node:test";
import { isPlateMenuStatus, menuReviewSearch, parseMenuReview, plateMenuMessages, plateMenuStatusFor } from "../src/lib/nfc/plate-menu-flow.ts";

const menuId = "3f000000-0000-4000-8000-000000000001";
const key = "plate-menu-12345678-1234-4234-8234-123456789abc";

test("revisao da associacao: ida e volta pela URL, recusando valores adulterados", () => {
  const search = Object.fromEntries(new URLSearchParams(menuReviewSearch({ menuId, baseRevision: 3, idempotencyKey: key }).slice(1)));
  assert.deepEqual(parseMenuReview(search), { menuId, baseRevision: 3, idempotencyKey: key, unknown: false });
  const unknown = Object.fromEntries(new URLSearchParams(menuReviewSearch({ menuId, baseRevision: 0, idempotencyKey: key }, true).slice(1)));
  assert.equal(parseMenuReview(unknown).unknown, true);
  for (const bad of [{ ...search, step: "review" }, { ...search, menu: "x" }, { ...search, base: "-1" }, { ...search, base: "01" },
    { ...search, key: "cfg-12345678-1234-4234-8234-123456789abc" }, { ...search, key: "plate-menu-x" }, {}]) {
    assert.equal(parseMenuReview(bad), null, JSON.stringify(bad));
  }
});

test("resultados da RPC viram mensagens sem detalhes internos", () => {
  assert.equal(plateMenuStatusFor({ status: "CONFIRMED", outcome: "COMMITTED", configurationId: "c", revision: 2, menuId }), "menu-configured");
  assert.equal(plateMenuStatusFor({ status: "CONFIRMED", outcome: "IDEMPOTENT_REPLAY", configurationId: "c", revision: 2, menuId }), "menu-replayed");
  for (const [reason, status] of [["REVISION_CONFLICT", "menu-revision-conflict"], ["MENU_UNAVAILABLE", "menu-unavailable"],
    ["DESTINATION_BLOCKED", "menu-blocked"], ["FORBIDDEN", "menu-forbidden"], ["IDEMPOTENCY_CONFLICT", "menu-idempotency-conflict"],
    ["INVALID_REQUEST", "menu-invalid"], ["TRANSACTION_ABORTED", "menu-failed"]]) {
    assert.equal(plateMenuStatusFor({ status: "ABORTED", reason }), status, reason);
  }
  assert.match(plateMenuMessages["menu-configured"].text, /próximas publicações/);
  assert.ok(Object.values(plateMenuMessages).every(m => !/motivo|autor|golpe|reason/i.test(m.text)));
  assert.equal(isPlateMenuStatus("menu-blocked"), true);
  assert.equal(isPlateMenuStatus("published"), false);
});
