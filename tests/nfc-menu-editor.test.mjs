import assert from "node:assert/strict";
import test from "node:test";
import { buildEditorView, buttonTypeLabels, buttonVisibility, editorInputFromDraft, impedimentText, parseDraftStatus, parseEditorPayload, parseMenuScope, previewMenu,
  publishImpediments, readDraftStatus, submittedInput } from "../src/lib/nfc/menu-editor.ts";
import { publicMenuPage, renderMenuPage } from "../src/lib/nfc/public-resolver-response.ts";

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
    status({ buttons: [button({ type: "WHATSAPP" })] }), status({ buttons: [{ ...button(), reason: "golpe" }] }), null]) {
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
  assert.deepEqual(previewMenu(draft), { name: "Café", description: null, theme: "LIGHT", buttons: [{ type: "WEBSITE", title: "Site", url: "https://a.example.com/" }], identity: null });
  assert.equal(previewMenu({ ...draft, displayName: null }), null, "sem nome: visitante ve a pagina neutra");
  assert.equal(previewMenu({ ...draft, buttons: [button({ destinationBlocked: true })] }), null, "todos bloqueados: pagina neutra");
});

test("M3.2 previa: identidade do RASCUNHO pela rota autenticada, nunca pela rota publica", () => {
  const draft = status().draft;
  const photo = "4e000000-0000-4000-8000-000000000001", cover = "4e000000-0000-4000-8000-000000000002";
  const framing = { focusX: 0.2, focusY: 0.4, zoom: 1.5 };
  const page = previewMenu(draft, { menuId: id, identity: { profile: { assetId: photo, framing }, cover: { assetId: cover, framing: { focusX: 0.5, focusY: 0.5, zoom: 1 } } } });
  assert.deepEqual(page.identity, { profile: { src: `/app/nfc/menus/${id}/identidade/${photo}`, framing },
    cover: { src: `/app/nfc/menus/${id}/identidade/${cover}`, framing: { focusX: 0.5, focusY: 0.5, zoom: 1 } } });
  const { html } = renderMenuPage(page);
  assert.ok(html.includes(`<img class="ip" src="/app/nfc/menus/${id}/identidade/${photo}"`) && html.includes(`<img class="ic" src="/app/nfc/menus/${id}/identidade/${cover}"`));
  assert.ok(!html.includes("/p/"), "sem URL publica na previa");
  // Rascunho sem foto: a previa mostra a inicial (como o visitante de uma publicacao antiga); sem capa: faixa tonal.
  const bare = renderMenuPage(previewMenu(draft, { menuId: id, identity: { profile: null, cover: null } })).html;
  assert.ok(bare.includes('<div class="palco vazio"></div><div class="folha"><header><div class="face" aria-hidden="true">C</div>') && !bare.includes("<img"));
  assert.equal(previewMenu(draft, { menuId: "x", identity: { profile: { assetId: photo, framing }, cover: null } }).identity, null, "id invalido: nenhuma URL");
  // A pagina publica recusa URLs do rascunho e vice-versa nao existe: o renderizador so aceita as duas rotas aprovadas.
  assert.equal(publicMenuPage("AbCdEfGhIjKlMnOpQrStUA", { ...previewMenu(draft), identity: null }).identity, null);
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
    buttons: [{ type: "WHATSAPP", title: "t".repeat(41), destinationUrl: "http://a.example.com/", visible: true }] }));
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

// ===== 08F.1: botao "Avaliar no Google" =====
const reviewUrl = "https://g.page/r/CQ6Nn3-3uKAmEBM/review";
const googleStatus = (overrides = {}) => button({ type: "GOOGLE_REVIEW", title: null, destinationUrl: reviewUrl, ...overrides });

test("08F.1 Google no rascunho: leitura, visibilidade, impedimentos e previa", () => {
  assert.ok(parseDraftStatus(status({ buttons: [googleStatus(), button({ position: 2 })] })), "tipo aceito na leitura do rascunho");
  assert.equal(buttonVisibility(googleStatus()), "PUBLIC", "sem titulo: o rotulo e padronizado");
  assert.equal(buttonVisibility(googleStatus({ destinationUrl: null })), "INCOMPLETE");
  assert.equal(buttonVisibility(googleStatus({ destinationUrl: "https://www.google.com/search?q=cafe" })), "INVALID", "busca generica");
  assert.equal(buttonVisibility(googleStatus({ destinationBlocked: true })), "BLOCKED");
  assert.equal(buttonVisibility(googleStatus({ visible: false })), "HIDDEN");
  const draft = status({ buttons: [googleStatus(), button({ position: 2 })] }).draft;
  assert.deepEqual(publishImpediments(draft), []);
  assert.deepEqual(publishImpediments({ ...draft, buttons: [googleStatus({ destinationUrl: null, visible: false }), button({ position: 2 })] }),
    [{ code: "INCOMPLETE_BUTTONS", positions: [1] }], "Google oculto sem link impede a publicacao");
  assert.deepEqual(publishImpediments({ ...draft, buttons: [googleStatus({ destinationUrl: "https://maps.app.goo.gl/abcdefghij" }), button({ position: 2 })] }),
    [{ code: "INVALID_BUTTONS", positions: [1] }]);
  assert.deepEqual(previewMenu(draft).buttons, [{ type: "GOOGLE_REVIEW", title: null, url: reviewUrl },
    { type: "WEBSITE", title: "Site", url: "https://a.example.com/" }], "Google primeiro, sem titulo");
  const view = buildEditorView(status({ buttons: [googleStatus({ destinationUrl: null, visible: true }), button({ position: 2 })] }));
  assert.deepEqual(view.notices, [{ position: 1, title: "Avaliar no Google", reason: "incompleto (falta título ou endereço)" }], "aviso com o rotulo padronizado");
});

test("08F.1 Google no formulario: titulo ignorado, link oficial, sempre primeiro, no maximo um", () => {
  const payload = (buttons) => JSON.stringify({ displayName: "Café", description: "", theme: "LIGHT", buttons });
  const ok = parseEditorPayload(payload([{ type: "WEBSITE", title: "Site", destinationUrl: "https://a.example.com/", visible: true },
    { type: "GOOGLE_REVIEW", title: "qualquer", destinationUrl: ` ${reviewUrl} `, visible: true }]));
  assert.deepEqual(ok.content.buttons, [{ position: 1, type: "GOOGLE_REVIEW", title: null, destinationUrl: reviewUrl, visible: true },
    { position: 2, type: "WEBSITE", title: "Site", destinationUrl: "https://a.example.com/", visible: true }], "Google vai para a posicao 1");
  const hidden = parseEditorPayload(payload([{ type: "GOOGLE_REVIEW", title: "", destinationUrl: "", visible: false }]));
  assert.deepEqual(hidden.content.buttons, [{ position: 1, type: "GOOGLE_REVIEW", title: null, destinationUrl: null, visible: false }], "rascunho incompleto permitido");
  const invalid = parseEditorPayload(payload([{ type: "GOOGLE_REVIEW", title: "", destinationUrl: "https://www.google.com/maps/place/Cafe", visible: true }]));
  assert.deepEqual(invalid.errors, [{ field: "destinationUrl", index: 0 }], "link fora dos formatos oficiais");
  const two = parseEditorPayload(payload([{ type: "GOOGLE_REVIEW", title: "", destinationUrl: "", visible: false },
    { type: "GOOGLE_REVIEW", title: "", destinationUrl: "", visible: false }]));
  assert.deepEqual(two.errors, [{ field: "buttons" }], "somente um Google por menu");
  assert.equal(buttonTypeLabels.GOOGLE_REVIEW, "Avaliar no Google");
});

test("Etapa 4: cor do menu no editor (ausente = manter; vazio = padrao; hexadecimal = trio para o tema)", async () => {
  const { parseEditorPayload, editorInputFromDraft, parseDraftStatus, previewMenu } = await import("../src/lib/nfc/menu-editor.ts");
  const base = { displayName: "Café", description: "", theme: "DARK", buttons: [{ type: "WEBSITE", title: "Site", destinationUrl: "https://cafe.example.com/", visible: true }] };
  assert.ok(!("accent" in parseEditorPayload(JSON.stringify(base)).content), "sem a chave: o banco mantem a cor atual");
  assert.equal(parseEditorPayload(JSON.stringify({ ...base, accent: "" })).content.accent, null, "padrao ADSCOM");
  const chosen = parseEditorPayload(JSON.stringify({ ...base, accent: "#572f19" })).content.accent;
  assert.deepEqual(chosen, { color: "#572F19", onColor: "#FFFFFF", inkColor: "#AE5E32" }, "trio calculado para o tema escuro");
  assert.deepEqual(parseEditorPayload(JSON.stringify({ ...base, accent: "vermelho" })).errors, [{ field: "accent" }]);
  const draft = { displayName: "Café", description: null, theme: "DARK", accent: chosen, buttons: [] };
  assert.equal(editorInputFromDraft(draft).accent, "#572F19", "editor reabre com a cor confirmada");
  const status = parseDraftStatus({ menu: { id: "11111111-1111-4111-8111-111111111111", organizationId: "22222222-2222-4222-8222-222222222222", draftRevision: 3,
    publicationRevision: 0, scopeRevision: 0, currentPublicationId: null }, draft: { ...draft, buttons: [{ position: 1, type: "WEBSITE", title: "Site",
      destinationUrl: "https://cafe.example.com/", visible: true, destinationBlocked: false }] } });
  assert.deepEqual(status.draft.accent, chosen);
  assert.deepEqual(previewMenu(status.draft).accent, chosen, "previa usa a cor do RASCUNHO");
  assert.equal(parseDraftStatus({ ...status, draft: { ...status.draft, accent: { color: "#572F19" } } }), null, "trio invalido recusado");
});
