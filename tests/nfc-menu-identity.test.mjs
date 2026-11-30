import assert from "node:assert/strict";
import test from "node:test";
import {
  identityAffectedScopes, identityPublishBlockers, isValidFraming, mergeIdentity, parseMenuIdentity, resolveIdentity,
} from "../src/lib/nfc/menu-identity.ts";

// Regras de domínio da identidade do menu (decisões de 19/11/2026, docs/nfc-produto.md):
// padrão por menu + substituições por unidade; foto obrigatória e não ocultável; capa opcional (herdar/substituir/ocultar);
// enquadramento independente; publicação conjunta com unidades afetadas; concorrência sem sobrescrita silenciosa.
const L1 = "11111111-1111-4111-8111-111111111111", L2 = "22222222-2222-4222-8222-222222222222", L3 = "33333333-3333-4333-8333-333333333333";
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc", D = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const centro = { focusX: 0.5, focusY: 0.5, zoom: 1 };
const img = (assetId, framing = centro) => ({ assetId, framing });
const base = () => ({ profile: img(A), cover: img(B), locations: {} });

test("enquadramento: só limites matemáticos (foco normalizado 0..1, zoom finito ≥ 1), sem teto de produto inventado", () => {
  assert.equal(isValidFraming(centro), true);
  assert.equal(isValidFraming({ focusX: 0, focusY: 1, zoom: 1 }), true);
  assert.equal(isValidFraming({ focusX: 0.2, focusY: 0.8, zoom: 3.5 }), true);
  for (const f of [{ focusX: -0.01, focusY: 0.5, zoom: 1 }, { focusX: 0.5, focusY: 1.01, zoom: 1 }, { focusX: 0.5, focusY: 0.5, zoom: 0.99 },
    { focusX: NaN, focusY: 0.5, zoom: 1 }, { focusX: 0.5, focusY: 0.5, zoom: Infinity }, { focusX: "0.5", focusY: 0.5, zoom: 1 },
    { focusX: 0.5, focusY: 0.5 }, { focusX: 0.5, focusY: 0.5, zoom: 1, extra: 1 }, null, [], "x"]) {
    assert.equal(isValidFraming(f), false, JSON.stringify(f));
  }
});

test("parseMenuIdentity aceita a forma canônica e recusa estruturas inválidas ou com campos extras", () => {
  const ok = { profile: img(A), cover: null, locations: { [L1]: { profile: { mode: "REPLACE", image: img(C) }, cover: { mode: "HIDE" } } } };
  assert.deepEqual(parseMenuIdentity(ok), ok);
  assert.deepEqual(parseMenuIdentity({ profile: null, cover: null, locations: {} }), { profile: null, cover: null, locations: {} }, "rascunho incompleto é representável");
  const ruins = [
    null, [], { profile: img(A), cover: null }, { profile: img(A), cover: null, locations: {}, extra: 1 },
    { profile: img("nao-uuid"), cover: null, locations: {} },
    { profile: img(A, { focusX: 2, focusY: 0, zoom: 1 }), cover: null, locations: {} },
    { profile: { assetId: A }, cover: null, locations: {} },
    { profile: img(A), cover: null, locations: { "nao-uuid": { profile: { mode: "INHERIT" }, cover: { mode: "INHERIT" } } } },
    { profile: img(A), cover: null, locations: { [L1]: { profile: { mode: "HIDE" }, cover: { mode: "INHERIT" } } } }, // foto NÃO pode ser ocultada
    { profile: img(A), cover: null, locations: { [L1]: { profile: { mode: "REPLACE" }, cover: { mode: "INHERIT" } } } },
    { profile: img(A), cover: null, locations: { [L1]: { profile: { mode: "INHERIT", image: img(C) }, cover: { mode: "INHERIT" } } } },
    { profile: img(A), cover: null, locations: { [L1]: { profile: { mode: "INHERIT" }, cover: { mode: "HIDE", image: img(C) } } } },
    { profile: img(A), cover: null, locations: { [L1]: { profile: { mode: "INHERIT" } } } },
  ];
  for (const v of ruins) assert.equal(parseMenuIdentity(v), null, JSON.stringify(v));
});

test("resolveIdentity: placa institucional e unidade sem substituição usam o padrão do menu", () => {
  const id = base();
  assert.deepEqual(resolveIdentity(id, null), { profile: img(A), profileSource: "MENU", cover: img(B), coverSource: "MENU" });
  assert.deepEqual(resolveIdentity(id, L1), { profile: img(A), profileSource: "MENU", cover: img(B), coverSource: "MENU" });
  assert.deepEqual(resolveIdentity({ ...id, cover: null }, L1).coverSource, "NONE");
});

test("resolveIdentity: capa herdada, substituída ou ocultada; foto herdada ou substituída", () => {
  const id = { ...base(), locations: {
    [L1]: { profile: { mode: "REPLACE", image: img(C, { focusX: 0.3, focusY: 0.4, zoom: 1.2 }) }, cover: { mode: "REPLACE", image: img(D) } },
    [L2]: { profile: { mode: "INHERIT" }, cover: { mode: "HIDE" } },
  } };
  assert.deepEqual(resolveIdentity(id, L1), { profile: img(C, { focusX: 0.3, focusY: 0.4, zoom: 1.2 }), profileSource: "LOCATION", cover: img(D), coverSource: "LOCATION" });
  assert.deepEqual(resolveIdentity(id, L2), { profile: img(A), profileSource: "MENU", cover: null, coverSource: "HIDDEN" });
  // ocultar é distinto de "sem capa no padrão": a unidade oculta mesmo que o padrão tenha capa
  assert.equal(resolveIdentity({ ...id, cover: null }, L2).coverSource, "HIDDEN");
  // substituir a capa vale mesmo quando o padrão não tem capa
  assert.equal(resolveIdentity({ ...id, cover: null }, L1).coverSource, "LOCATION");
});

test("publicação: foto do padrão obrigatória e foto resolvível em toda unidade afetada", () => {
  assert.deepEqual(identityPublishBlockers(base(), [L1, L2]), []);
  const semPadrao = { profile: null, cover: null, locations: { [L1]: { profile: { mode: "REPLACE", image: img(C) }, cover: { mode: "INHERIT" } } } };
  assert.deepEqual(identityPublishBlockers(semPadrao, [L1, L2]), [{ scope: "MENU", code: "PROFILE_REQUIRED" }, { scope: L2, code: "PROFILE_REQUIRED" }]);
  assert.deepEqual(identityPublishBlockers(semPadrao, []), [{ scope: "MENU", code: "PROFILE_REQUIRED" }]);
  // capa ausente ou oculta nunca bloqueia
  assert.deepEqual(identityPublishBlockers({ profile: img(A), cover: null, locations: { [L1]: { profile: { mode: "INHERIT" }, cover: { mode: "HIDE" } } } }, [L1]), []);
});

test("unidades afetadas: mudança no padrão afeta só quem herda; mudança da unidade afeta só ela", () => {
  const antes = { ...base(), locations: { [L1]: { profile: { mode: "REPLACE", image: img(C) }, cover: { mode: "HIDE" } } } };
  const novoPadrao = { ...antes, profile: img(D) };
  assert.deepEqual(identityAffectedScopes(antes, novoPadrao, [L1, L2, L3]), { menu: true, locations: [L2, L3] });
  const novaCapaPadrao = { ...antes, cover: img(D) };
  assert.deepEqual(identityAffectedScopes(antes, novaCapaPadrao, [L1, L2]), { menu: true, locations: [L2] }, "L1 oculta a capa: não é afetada");
  const soL2 = { ...antes, locations: { ...antes.locations, [L2]: { profile: { mode: "INHERIT" }, cover: { mode: "HIDE" } } } };
  assert.deepEqual(identityAffectedScopes(antes, soL2, [L1, L2, L3]), { menu: false, locations: [L2] });
  const reenquadrar = { ...antes, profile: img(A, { focusX: 0.5, focusY: 0.2, zoom: 1 }) };
  assert.deepEqual(identityAffectedScopes(antes, reenquadrar, [L1, L2]).locations, [L2], "enquadramento também é mudança");
  // substituição que repete exatamente o resultado herdado não muda o que o visitante vê
  const igualHerdado = { ...antes, locations: { ...antes.locations, [L2]: { profile: { mode: "REPLACE", image: img(A) }, cover: { mode: "INHERIT" } } } };
  assert.deepEqual(identityAffectedScopes(antes, igualHerdado, [L2]), { menu: false, locations: [] });
});

test("concorrência: alterações em partes diferentes se combinam; a mesma parte com valores diferentes conflita", () => {
  const b0 = base();
  const minha = { ...b0, cover: img(D) };                                                                   // muda a capa do padrão
  const deles = { ...b0, locations: { [L1]: { profile: { mode: "REPLACE", image: img(C) }, cover: { mode: "INHERIT" } } } }; // muda a foto da L1
  assert.deepEqual(mergeIdentity(b0, minha, deles), { ok: true, merged: { ...b0, cover: img(D), locations: deles.locations } });
  // mesma alteração dos dois lados: sem conflito
  assert.deepEqual(mergeIdentity(b0, minha, minha), { ok: true, merged: minha });
  // mesma parte, valores diferentes: conflito explícito, nada é sobrescrito
  const outra = { ...b0, cover: img(C) };
  assert.deepEqual(mergeIdentity(b0, minha, outra), { ok: false, conflicts: ["MENU_COVER"] });
  // foto e capa da mesma unidade são partes independentes
  const m2 = { ...b0, locations: { [L1]: { profile: { mode: "REPLACE", image: img(C) }, cover: { mode: "INHERIT" } } } };
  const t2 = { ...b0, locations: { [L1]: { profile: { mode: "INHERIT" }, cover: { mode: "HIDE" } } } };
  assert.deepEqual(mergeIdentity(b0, m2, t2), { ok: true, merged: { ...b0, locations: { [L1]: { profile: { mode: "REPLACE", image: img(C) }, cover: { mode: "HIDE" } } } } });
  const t3 = { ...b0, locations: { [L1]: { profile: { mode: "REPLACE", image: img(D) }, cover: { mode: "INHERIT" } } } };
  assert.deepEqual(mergeIdentity(b0, m2, t3), { ok: false, conflicts: [`${L1}:PROFILE`] });
  // substituição que volta a herdar dos dois lados normaliza (sem entrada vazia)
  assert.deepEqual(mergeIdentity(m2, b0, b0), { ok: true, merged: b0 });
});
