import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizeUnits } from "../src/lib/dashboard/settings.ts";

const loc = (id, name) => ({ id, name, created_at: "2026-11-01T12:00:00Z" });
const plate = (location_id, status = "PREPARED") => ({ location_id, status });

test("Unidades: cada unidade conta as próprias placas e as ativas", () => {
  const result = summarizeUnits([loc("a", "Centro"), loc("b", "Bairro")], [plate("a", "ACTIVE"), plate("a"), plate("b", "ACTIVE")]);
  assert.deepEqual(result.units.map(unit => [unit.name, unit.plates, unit.active]), [["Bairro", 1, 1], ["Centro", 2, 1]]);
  assert.equal(result.totalPlates, 3);
  assert.equal(result.activePlates, 2);
  assert.equal(result.unassigned, 0);
});

test("Unidades: placa sem unidade ou de unidade desconhecida fica em 'sem unidade'", () => {
  const result = summarizeUnits([loc("a", "Centro")], [plate(null), plate("zzz", "ACTIVE")]);
  assert.equal(result.unassigned, 2);
  assert.equal(result.units[0].plates, 0);
  assert.equal(result.totalPlates, 2);
});

test("Unidades: ordem alfabética em português (acentos não jogam para o fim)", () => {
  const result = summarizeUnits([loc("1", "Vila"), loc("2", "Água Verde"), loc("3", "Batel")], []);
  assert.deepEqual(result.units.map(unit => unit.name), ["Água Verde", "Batel", "Vila"]);
});

test("Unidades: só o status ACTIVE conta como ativa", () => {
  const result = summarizeUnits([loc("a", "Centro")], [plate("a", "INACTIVE"), plate("a", "PREPARED")]);
  assert.equal(result.units[0].active, 0);
  assert.equal(result.activePlates, 0);
});
