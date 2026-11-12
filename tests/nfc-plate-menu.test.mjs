import assert from "node:assert/strict";
import test from "node:test";
import { classifyPlateMenuData, classifyPlateMenuError, configurePlateMenu, isConfigurePlateMenuRequest, newPlateMenuIdempotencyKey }
  from "../src/lib/nfc/plate-menu-configuration.ts";
import { describeConfiguration, loadCurrentConfigurations, loadMenuPublicDestinations, menuPublicNote } from "../src/lib/nfc/plate-configuration-view.ts";
import { classifyConfigurationData } from "../src/lib/nfc/plate-configuration.ts";

const plateId = "4b000000-0000-4000-8000-000000000001";
const menuId = "3b000000-0000-4000-8000-000000000001";
const configId = "5b000000-0000-4000-8000-000000000001";
const request = { plateId, baseRevision: 0, menuId, idempotencyKey: "plate-menu-1" };
const response = (overrides = {}) => ({ outcome: "COMMITTED", configurationId: configId,
  plate: { id: plateId, configurationRevision: 1, currentConfigurationId: configId },
  current: { id: configId, revision: 1, mode: "MENU", destinationUrl: null, menuId }, ...overrides });

test("associacao placa-menu: pedido validado antes de enviar", async () => {
  assert.equal(isConfigurePlateMenuRequest(request), true);
  for (const bad of [{ ...request, menuId: "x" }, { ...request, baseRevision: -1 }, { ...request, idempotencyKey: "com espaco" }, null]) {
    assert.equal(isConfigurePlateMenuRequest(bad), false);
  }
  let calls = 0;
  const client = { rpc: async () => { calls += 1; return { data: response(), error: null }; } };
  assert.deepEqual(await configurePlateMenu(client, { ...request, menuId: "x" }), { status: "ABORTED", reason: "INVALID_REQUEST" });
  assert.equal(calls, 0);
  assert.deepEqual(await configurePlateMenu(client, request),
    { status: "CONFIRMED", outcome: "COMMITTED", configurationId: configId, revision: 1, menuId });
  assert.match(newPlateMenuIdempotencyKey(), /^plate-menu-[0-9a-f-]{36}$/);
});

test("associacao placa-menu: respostas e erros classificados", () => {
  assert.deepEqual(classifyPlateMenuError({ code: "PT422" }), { status: "ABORTED", reason: "MENU_UNAVAILABLE" });
  assert.deepEqual(classifyPlateMenuError({ code: "42501" }), { status: "ABORTED", reason: "FORBIDDEN" });
  assert.deepEqual(classifyPlateMenuError({ code: "PT409" }), { status: "ABORTED", reason: "REVISION_CONFLICT" });
  assert.deepEqual(classifyPlateMenuError({ code: "23505" }), { status: "ABORTED", reason: "IDEMPOTENCY_CONFLICT" });
  assert.deepEqual(classifyPlateMenuError(null), { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" });
  const unknown = { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
  assert.deepEqual(classifyPlateMenuData(response({ current: { ...response().current, menuId: "3b000000-0000-4000-8000-000000000009" } }), request), unknown,
    "outro menu");
  assert.deepEqual(classifyPlateMenuData(response({ current: { ...response().current, mode: "DIRECT", destinationUrl: "https://x.example.com/", menuId: null } }), request),
    unknown, "configuracao atual nao e MENU");
  assert.deepEqual(classifyPlateMenuData(response({ current: { ...response().current, revision: 2 }, plate: { ...response().plate, configurationRevision: 2 } }), request),
    unknown, "revisao inesperada no commit");
  assert.equal(classifyPlateMenuData(response({ outcome: "IDEMPOTENT_REPLAY", current: { ...response().current, revision: 3 },
    plate: { ...response().plate, configurationRevision: 3 } }), request).status, "CONFIRMED", "replay informa a configuracao atual");
});

test("repeticao de DIRECT antigo com a placa em MENU: classificada como UNKNOWN (apresentacao)", () => {
  const direct = { plateId, baseRevision: 0, idempotencyKey: "cfg-old", destinationUrl: "https://antigo.example.com/" };
  const replay = { outcome: "IDEMPOTENT_REPLAY", configurationId: "5b000000-0000-4000-8000-000000000000",
    plate: { id: plateId, configurationRevision: 2, currentConfigurationId: configId },
    current: { id: configId, revision: 2, mode: "MENU", destinationUrl: null, menuId } };
  assert.deepEqual(classifyConfigurationData(replay, direct), { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" });
});

test("exibicao da configuracao vigente: DIRECT e MENU, falha explicita", async () => {
  assert.equal(describeConfiguration({ mode: "DIRECT", destinationUrl: "https://a.example.com/" }), "https://a.example.com/");
  assert.equal(describeConfiguration({ mode: "MENU", menuId, menuName: "Café" }), "Menu Digital — Café");
  assert.equal(describeConfiguration({ mode: "MENU", menuId, menuName: null }), "Menu Digital — sem nome");
  assert.match(menuPublicNote, /omitidos a cada acesso/);
  const tables = {
    nfc_plate_configurations: [{ id: "c1", mode: "DIRECT", destination_url: "https://a.example.com/", menu_id: null },
      { id: "c2", mode: "MENU", destination_url: null, menu_id: menuId }],
    nfc_menus: [{ id: menuId, display_name: "Café" }],
  };
  const fake = (fail) => ({ from: (table) => ({ select: () => {
    const chain = { eq: () => chain, in: async () => fail === table ? { data: null, error: { code: "42501" } } : { data: tables[table], error: null } };
    return chain;
  } }) });
  const map = await loadCurrentConfigurations(fake(), "org", ["c1", "c2"]);
  assert.deepEqual(map.get("c1"), { mode: "DIRECT", destinationUrl: "https://a.example.com/" });
  assert.deepEqual(map.get("c2"), { mode: "MENU", menuId, menuName: "Café" });
  assert.equal(await loadCurrentConfigurations(fake("nfc_menus"), "org", ["c1", "c2"]), undefined, "falha de leitura nao e inferida");
});

test("C9 na tela: destinos visiveis da publicacao vigente por menu; falha explicita", async () => {
  const data = {
    nfc_menus: [{ id: "m1", current_publication_id: "p1" }, { id: "m2", current_publication_id: null }],
    nfc_menu_publication_buttons: [{ publication_id: "p1", destination_url: "https://a.example.com/" }, { publication_id: "p1", destination_url: "https://a.example.com/" }],
  };
  const calls = [];
  const fake = (fail) => ({ from: (table) => ({ select: () => {
    const chain = { eq: (column, value) => { calls.push([table, column, value]); return chain; },
      in: async () => fail === table ? { data: null, error: { code: "42501" } } : { data: data[table], error: null } };
    return chain;
  } }) });
  const map = await loadMenuPublicDestinations(fake(), "org", ["m1", "m2"]);
  assert.deepEqual([...map.get("m1")], ["https://a.example.com/"], "mesma URL em varios botoes conta uma vez");
  assert.deepEqual([...map.get("m2")], [], "menu sem publicacao vigente nao tem destinos");
  assert.ok(calls.some(([table, column, value]) => table === "nfc_menu_publication_buttons" && column === "visible" && value === true), "somente visiveis");
  assert.equal(await loadMenuPublicDestinations(fake("nfc_menu_publication_buttons"), "org", ["m1"]), undefined);
});
