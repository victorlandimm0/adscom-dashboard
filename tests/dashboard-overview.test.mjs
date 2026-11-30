import assert from "node:assert/strict";
import { test } from "node:test";
import { buildOverview } from "../src/lib/dashboard/overview.ts";

const menu = (id, draftRevision, publishedDraftRevision) => ({ id, draftRevision, publishedDraftRevision });
const plate = (status, destination) => ({ status, destination });

test("Visão geral: falha em qualquer leitura vira estado indisponível, sem números", () => {
  for (const input of [{ menus: null, plates: [] }, { menus: [], plates: null }]) {
    const overview = buildOverview(input);
    assert.equal(overview.next.kind, "unavailable");
    assert.deepEqual(overview.next.cta, { label: "Tentar novamente", href: "/app" });
  }
  assert.equal(buildOverview({ menus: null, plates: [] }).menus, null);
  assert.equal(buildOverview({ menus: [], plates: null }).plates, null);
});

test("Visão geral: sem menu, a próxima ação leva à lista de menus (a criação acontece lá)", () => {
  const overview = buildOverview({ menus: [], plates: [] });
  assert.equal(overview.next.kind, "create-menu");
  assert.deepEqual(overview.next.cta, { label: "Ir para os menus", href: "/app/nfc/menus" });
  assert.deepEqual(overview.menus, { total: 0, neverPublished: 0, pendingChanges: 0, published: 0 });
});

test("Visão geral: menu nunca publicado leva ao editor desse menu, nunca publica direto", () => {
  const overview = buildOverview({ menus: [menu("m1", 3, null)], plates: [] });
  assert.equal(overview.next.kind, "review-draft");
  assert.deepEqual(overview.next.cta, { label: "Revisar o menu", href: "/app/nfc/menus/m1" });
  assert.ok(!overview.next.cta.href.includes("publicar"));
  assert.deepEqual(overview.menus, { total: 1, neverPublished: 1, pendingChanges: 0, published: 0 });
});

test("Visão geral: menu publicado com rascunho mais novo pede revisão das alterações", () => {
  const overview = buildOverview({ menus: [menu("m1", 2, 2), menu("m2", 5, 4)], plates: [] });
  assert.equal(overview.next.kind, "review-changes");
  assert.deepEqual(overview.next.cta, { label: "Revisar alterações", href: "/app/nfc/menus/m2" });
  assert.deepEqual(overview.menus, { total: 2, neverPublished: 0, pendingChanges: 1, published: 2 });
});

test("Visão geral: menus publicados e nenhuma placa aguardam a ADSCOM", () => {
  const overview = buildOverview({ menus: [menu("m1", 2, 2)], plates: [] });
  assert.equal(overview.next.kind, "await-plates");
  assert.deepEqual(overview.next.cta, { label: "Abrir menus", href: "/app/nfc/menus" });
  assert.deepEqual(overview.plates, { total: 0, active: 0, prepared: 0, inactive: 0 });
});

test("Visão geral: placas sem nenhuma ativa aguardam ativação", () => {
  const overview = buildOverview({ menus: [menu("m1", 1, 1)], plates: [plate("PREPARED", null), plate("INACTIVE", null)] });
  assert.equal(overview.next.kind, "await-activation");
  assert.deepEqual(overview.next.cta, { label: "Ver placas", href: "/app/nfc" });
  assert.deepEqual(overview.plates, { total: 2, active: 0, prepared: 1, inactive: 1 });
});

test("Visão geral: placa ativa sem destino pede a escolha do destino", () => {
  const overview = buildOverview({ menus: [menu("m1", 1, 1)], plates: [plate("ACTIVE", null), plate("ACTIVE", "MENU")] });
  assert.equal(overview.next.kind, "set-destination");
  assert.deepEqual(overview.next.cta, { label: "Ver placas", href: "/app/nfc" });
  assert.deepEqual(overview.destinations, { menu: 1, direct: 0, none: 1 });
});

test("Visão geral: tudo publicado sugere abrir os menus para atualizar links", () => {
  const overview = buildOverview({ menus: [menu("m1", 1, 1)], plates: [plate("ACTIVE", "MENU"), plate("ACTIVE", "DIRECT")] });
  assert.equal(overview.next.kind, "all-set");
  assert.deepEqual(overview.next.cta, { label: "Abrir menus", href: "/app/nfc/menus" });
  assert.deepEqual(overview.destinations, { menu: 1, direct: 1, none: 0 });
});

test("Visão geral: destino desconhecido não vira número nem decide a próxima ação", () => {
  const overview = buildOverview({ menus: [menu("m1", 1, 1)], plates: [plate("ACTIVE", "UNKNOWN")] });
  assert.equal(overview.destinations, null);
  assert.equal(overview.next.kind, "all-set");
});

test("Visão geral: estado de placa desconhecido conta no total, não nas categorias", () => {
  const overview = buildOverview({ menus: [], plates: [plate("ARCHIVED", null)] });
  assert.deepEqual(overview.plates, { total: 1, active: 0, prepared: 0, inactive: 0 });
});
