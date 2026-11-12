import assert from "node:assert/strict";
import test from "node:test";
import { buildEditorView, buttonVisibility, editorInputFromDraft, impedimentText, parseDraftStatus, parseEditorPayload, parseMenuScope, previewMenu,
  publishImpediments, readDraftStatus, submittedInput } from "../src/lib/nfc/menu-editor.ts";

const cp = (...points) => String.fromCodePoint(...points);
const id = "3e000000-0000-4000-8000-000000000001";
const org = "2e000000-0000-4000-8000-000000000001";
const button = (overrides = {}) => ({ position: 1, type: "WEBSITE", title: "Site", destinationUrl: "https://a.example.com/", visible: true, destinationBlocked: false, ...overrides });
const status = (draft = {}, menu = {}) => ({
  menu: { id, organizationId: org, draftRevision: 3, publicationRevision: 1, scopeRevision: 2, currentPublicationId: null, ...menu },
  draft: { displayName: "Café", description: null, theme: "LIGHT", buttons: [button()], ...draft },
});

test("leitura estrita das RPCs: formato exato ou erro", async () => {
  assert.deepEqual(parseDraftStatus(status()), status());
  for (const bad of [{ ...status(), extra: 1 }, status({}, { draftRevision: 0 }), status({ theme: "BLUE" }), status({ buttons: [button({ destinationBlocked: "no" })] }),
    status({ buttons: [button({ type: "GOOGLE_REVIEW" })] }), status({ buttons: [{ ...button(), reason: "golpe" }] }), null]) {
    assert.equal(parseDraftStatus(bad), null, JSON.stringify(bad)?.slice(0, 80));
  }
  const scope = { menuId: id, scopeRevision: 4, plates: [{ plateId: "p", publicCode: "c", status: "INACTIVE", locationId: null, plateBlocked: true, activeAndUnblocked: false }] };
  assert.deepEqual(parseMenuScope(scope), scope);
  assert.equal(parseMenuScope({ ...scope, plates: [{ ...scope.plates[0], appliedReason: "x" }] }), null, "campo inesperado (ex.: motivo) recusado");
  const client = (data, error = null) => ({ rpc: async () => ({ data, error }) });
  assert.deepEqual(await readDraftStatus(client(null, { code: "42501" }), id), { status: "FORBIDDEN" });
  assert.deepEqual(await readDraftStatus(client({ bad: true }), id), { status: "ERROR" });
  assert.deepEqual(await readDraftStatus(client(status()), "x"), { status: "FORBIDDEN" }, "id invalido nao consulta");
  assert.equal((await readDraftStatus(client(status()), id)).status, "OK");
});

test("visibilidade publica e pre-visualizacao fiel (mesmos filtros do resolver)", () => {
  assert.equal(buttonVisibility(button()), "PUBLIC");
  assert.equal(buttonVisibility(button({ visible: false })), "HIDDEN");
  assert.equal(buttonVisibility(button({ title: null })), "INCOMPLETE");
  assert.equal(buttonVisibility(button({ destinationUrl: "http://a.example.com/" })), "INVALID");
  assert.equal(buttonVisibility(button({ destinationBlocked: true })), "BLOCKED");
  const draft = status({ buttons: [button(), button({ position: 2, title: "Oculto", visible: false }), button({ position: 3, title: "Bloq", destinationBlocked: true }),
    button({ position: 4, title: null })] }).draft;
  assert.deepEqual(previewMenu(draft), { name: "Café", description: null, theme: "LIGHT", buttons: [{ type: "WEBSITE", title: "Site", url: "https://a.example.com/" }] });
  assert.equal(previewMenu({ ...draft, displayName: null }), null, "sem nome: visitante ve a pagina neutra");
  assert.equal(previewMenu({ ...draft, buttons: [button({ destinationBlocked: true })] }), null, "todos bloqueados: pagina neutra");
});

test("impedimentos de publicacao espelham a regra do banco", () => {
  assert.deepEqual(publishImpediments(status().draft), []);
  assert.deepEqual(publishImpediments(status({ displayName: null, buttons: [] }).draft).map(i => i.code), ["NAME_MISSING", "NO_BUTTONS"]);
  assert.deepEqual(publishImpediments(status({ buttons: [button({ visible: false })] }).draft).map(i => i.code), ["NO_VISIBLE_BUTTON"]);
  const mixed = publishImpediments(status({ buttons: [button(), button({ position: 2, title: null, visible: false }),
    button({ position: 3, destinationUrl: "http://x.example.com/" }), button({ position: 4, destinationBlocked: true }),
    button({ position: 5, destinationBlocked: true, visible: false })] }).draft);
  assert.deepEqual(mixed, [{ code: "INCOMPLETE_BUTTONS", positions: [2] }, { code: "INVALID_BUTTONS", positions: [3] }, { code: "BLOCKED_VISIBLE_BUTTONS", positions: [4] }],
    "oculto incompleto impede; oculto bloqueado nao impede (D2)");
  assert.match(impedimentText(mixed[0]), /nº 2/);
  const view = buildEditorView(status({ buttons: [button(), button({ position: 2, visible: false, title: "Oculto" })] }));
  assert.deepEqual(view, { draftRevision: 3, impediments: [], publishable: true, visitorSeesMenu: true, notices: [{ position: 2, title: "Oculto", reason: "oculto" }] });
});

test("formulario do editor: normaliza, aceita incompleto, recusa formato invalido", () => {
  const payload = (value) => JSON.stringify(value);
  const ok = parseEditorPayload(payload({ displayName: `  Cafe${cp(0x301)} `, description: "", theme: "DARK",
    buttons: [{ type: "SCHEDULING", title: "", destinationUrl: "  ", visible: false }, { type: "WEBSITE", title: "Site", destinationUrl: " https://a.example.com/ ", visible: true }] }));
  assert.deepEqual(ok, { content: { displayName: "Café", description: null, theme: "DARK", buttons: [
    { position: 1, type: "SCHEDULING", title: null, destinationUrl: null, visible: false },
    { position: 2, type: "WEBSITE", title: "Site", destinationUrl: "https://a.example.com/", visible: true }] } }, "ordem do array = posicoes; vazio = ausente");
  assert.deepEqual(parseEditorPayload(payload({ displayName: "", description: "", theme: "LIGHT", buttons: [] })),
    { content: { displayName: null, description: null, theme: "LIGHT", buttons: [] } }, "rascunho vazio permitido");
  const bad = parseEditorPayload(payload({ displayName: "a\nb", description: "x".repeat(161), theme: "BLUE",
    buttons: [{ type: "GOOGLE_REVIEW", title: "t".repeat(41), destinationUrl: "http://a.example.com/", visible: true }] }));
  assert.deepEqual(bad.errors.map(e => `${e.field}${e.index ?? ""}`).sort(), ["description", "destinationUrl0", "displayName", "theme", "title0", "type0"].sort());
  assert.deepEqual(parseEditorPayload("{"), { errors: [{ field: "buttons" }] });
  assert.deepEqual(parseEditorPayload(payload({ displayName: "", description: "", theme: "LIGHT", buttons: Array.from({ length: 11 }, () => ({})) })),
    { errors: [{ field: "buttons" }] }, "11 botoes recusado");
  assert.deepEqual(parseEditorPayload("x".repeat(40000)), { errors: [{ field: "buttons" }] }, "payload grande recusado");
});

test("entrada devolvida ao usuario (conflito/erro) e entrada a partir do rascunho", () => {
  assert.deepEqual(submittedInput(JSON.stringify({ displayName: "Meu texto", description: "d", theme: "DARK",
    buttons: [{ type: "FOOD_MENU", title: "T", destinationUrl: "https://x/", visible: true }, { type: "EVIL", title: 3 }] })),
  { displayName: "Meu texto", description: "d", theme: "DARK", buttons: [{ type: "FOOD_MENU", title: "T", destinationUrl: "https://x/", visible: true },
    { type: "WEBSITE", title: "", destinationUrl: "", visible: false }] });
  assert.equal(submittedInput("nao json"), null);
  assert.deepEqual(editorInputFromDraft(status({ displayName: null, buttons: [button({ title: null, destinationUrl: null })] }).draft),
    { displayName: "", description: "", theme: "LIGHT", buttons: [{ type: "WEBSITE", title: "", destinationUrl: "", visible: true }] });
});
