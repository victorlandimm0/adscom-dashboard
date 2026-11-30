import assert from "node:assert/strict";
import test from "node:test";
import { isMenuText, menuTextLength, menuTextLimits, prepareMenuText } from "../src/lib/nfc/menu-text.ts";
import { classifyMenuError, createMenu, isMenuDraftContent, isPublishableDraft, newMenuIdempotencyKey, publishMenu, saveMenuDraft }
  from "../src/lib/nfc/menus.ts";

const cp = (...points) => String.fromCodePoint(...points);
const menuId = "3a000000-0000-4000-8000-000000000001";
const orgId = "2a000000-0000-4000-8000-000000000001";
const button = (overrides = {}) => ({ position: 1, type: "WEBSITE", title: "Site", destinationUrl: "https://loja.example.com/", visible: true, ...overrides });
const content = (overrides = {}) => ({ displayName: "Loja", description: null, theme: "LIGHT", buttons: [button()], ...overrides });
const menuState = (overrides = {}) => ({ id: menuId, organizationId: orgId, draftRevision: 2, publicationRevision: 0, currentPublicationId: null, ...overrides });

test("texto do menu: NFC, pontos de codigo e linha unica", () => {
  assert.equal(isMenuText("Café da Praça", 80), true);
  assert.equal(isMenuText("e".repeat(80), 80), true);
  assert.equal(isMenuText("e".repeat(81), 80), false);
  assert.equal(isMenuText(cp(0xe9).repeat(80), 80), true);
  assert.equal(isMenuText(`Cafe${cp(0x301)}`, 80), false, "NFD recusado");
  assert.equal(isMenuText(cp(0x1f355).repeat(40), 40), true, "emoji conta 1 ponto (2 unidades UTF-16)");
  assert.equal(cp(0x1f355).repeat(40).length, 80, ".length contaria o dobro");
  assert.equal(menuTextLength(cp(0x1f468, 0x200d, 0x1f469)), 3, "sequencia ZWJ conta 3 pontos");
  for (const bad of ["", " x", "x ", `x${cp(0xa0)}`, `${cp(0x3000)}x`, "a\nb", "a\tb", `a${cp(0x85)}b`, `a${cp(0x2028)}b`,
    `a${cp(0x202e)}b`, `a${cp(0x200f)}b`, `a${cp(0x2066)}b`, `a${cp(0x61c)}b`, `a${cp(0x200b)}b`, `a${cp(0xfeff)}b`, `a${cp(0x2060)}b`,
    `a${cp(0)}b`, `a${String.fromCharCode(0xd800)}b`, cp(0xf900)]) {
    assert.equal(isMenuText(bad, 80), false, JSON.stringify(bad));
  }
  assert.equal(isMenuText(`a${cp(0xa0)}b`, 80), true, "NBSP interno aceito");
  assert.equal(isMenuText(`a${cp(0x200d)}b`, 80), true, "ZWJ aceito (emoji e escritas)");
  assert.equal(isMenuText(null, 80), false);
  assert.equal(isMenuText("x", Number.NaN), false);
});

test("prepareMenuText normaliza NFC e remove espacos/quebras nas pontas", () => {
  assert.equal(prepareMenuText(`  Cafe${cp(0x301)}\n`), "Café");
  assert.equal(prepareMenuText(`${cp(0x3000)}${cp(0xa0)} `), null);
  assert.equal(prepareMenuText("a\nb"), "a\nb", "interno nao e corrigido; validacao recusa");
  assert.equal(isMenuText(prepareMenuText("a\nb"), 80), false);
  assert.equal(prepareMenuText(42), null);
  assert.deepEqual(menuTextLimits, { displayName: 80, description: 160, buttonTitle: 40 });
});

test("rascunho: formato validado, incompleto permitido", () => {
  assert.equal(isMenuDraftContent(content()), true);
  assert.equal(isMenuDraftContent(content({ displayName: null, buttons: [] })), true, "incompleto (D3)");
  assert.equal(isMenuDraftContent(content({ buttons: [button({ title: null, destinationUrl: null, visible: false })] })), true);
  const rejected = [
    content({ theme: "BLUE" }), content({ displayName: "" }), content({ description: "a\nb" }), { ...content(), extra: 1 },
    // 08F.1: Google com titulo (o rotulo e padronizado), link fora dos formatos oficiais, visivel fora da posicao 1, dois Google.
    content({ buttons: [button({ type: "GOOGLE_REVIEW", title: "Avalie", destinationUrl: null })] }),
    content({ buttons: [button({ type: "GOOGLE_REVIEW", title: null, destinationUrl: "https://www.google.com/search?q=loja" })] }),
    content({ buttons: [button({ position: 2, type: "GOOGLE_REVIEW", title: null, destinationUrl: null, visible: true })] }),
    content({ buttons: [button({ type: "GOOGLE_REVIEW", title: null, destinationUrl: null, visible: false }),
      button({ position: 2, type: "GOOGLE_REVIEW", title: null, destinationUrl: null, visible: false })] }),
    content({ buttons: [button({ type: "WHATSAPP" })] }), content({ buttons: [button({ position: 11 })] }),
    content({ buttons: [button({ position: 1.5 })] }), content({ buttons: [button(), button({ type: "FOOD_MENU" })] }),
    content({ buttons: [button({ destinationUrl: "http://loja.example.com/" })] }), content({ buttons: [button({ title: "t".repeat(41) })] }),
    content({ buttons: Array.from({ length: 11 }, (_, i) => button({ position: (i % 10) + 1 })) }),
    content({ buttons: [{ ...button(), icon: "x" }] }), [], null,
  ];
  for (const value of rejected) assert.equal(isMenuDraftContent(value), false, JSON.stringify(value));
  const ten = content({ buttons: Array.from({ length: 10 }, (_, i) => button({ position: i + 1, visible: i === 0 })) });
  assert.equal(isMenuDraftContent(ten), true, "10 configurados, ocultos contam");
  // 08F.1: Google aceito no rascunho (incompleto permitido), sempre sem titulo; oculto pode ficar em qualquer posicao.
  const google = (overrides = {}) => button({ type: "GOOGLE_REVIEW", title: null, destinationUrl: "https://g.page/r/CQ6Nn3-3uKAmEBM/review", ...overrides });
  for (const value of [content({ buttons: [google(), button({ position: 2 })] }), content({ buttons: [google({ destinationUrl: null })] }),
    content({ buttons: [button(), google({ position: 5, visible: false })] }),
    content({ buttons: [google({ destinationUrl: "https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4" })] })]) {
    assert.equal(isMenuDraftContent(value), true, JSON.stringify(value).slice(0, 120));
  }
});

test("pre-verificacao de publicacao: todos os configurados completos e um visivel", () => {
  assert.equal(isPublishableDraft(content()), true);
  assert.equal(isPublishableDraft(content({ displayName: null })), false);
  assert.equal(isPublishableDraft(content({ buttons: [] })), false);
  assert.equal(isPublishableDraft(content({ buttons: [button({ visible: false })] })), false);
  assert.equal(isPublishableDraft(content({ buttons: [button(), button({ position: 2, title: null, visible: false })] })), false, "oculto incompleto");
  // 08F.1: Google completo = link oficial (sem titulo); Google sem link nao publica, inclusive oculto.
  const google = (overrides = {}) => button({ type: "GOOGLE_REVIEW", title: null, destinationUrl: "https://g.page/r/CQ6Nn3-3uKAmEBM/review", ...overrides });
  assert.equal(isPublishableDraft(content({ buttons: [google(), button({ position: 2 })] })), true);
  assert.equal(isPublishableDraft(content({ buttons: [google()] })), true, "somente o Google visivel tambem conta como botao utilizavel");
  assert.equal(isPublishableDraft(content({ buttons: [google({ destinationUrl: null, visible: false }), button({ position: 2 })] })), false, "Google oculto sem link");
});

test("classificacao de erros do banco", () => {
  for (const [code, reason] of [["42501", "FORBIDDEN"], ["PT409", "REVISION_CONFLICT"], ["23505", "IDEMPOTENCY_CONFLICT"],
    ["22023", "INVALID_REQUEST"], ["PT422", "NOT_PUBLISHABLE"], ["PT423", "DESTINATION_BLOCKED"], ["55000", "ISOLATION_UNAVAILABLE"],
    ["XX000", "TRANSACTION_ABORTED"], ["PGRST301", "FORBIDDEN"]]) {
    assert.deepEqual(classifyMenuError({ code }), { status: "ABORTED", reason });
  }
  assert.deepEqual(classifyMenuError({ message: "fetch failed" }), { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" });
  assert.match(newMenuIdempotencyKey("publish"), /^menu-publish-[0-9a-f-]{36}$/);
});

test("RPCs: nada e enviado com pedido invalido; respostas verificadas", async () => {
  const calls = [];
  const client = (data, error = null) => ({ rpc: async (fn, args) => { calls.push([fn, args]); return { data, error }; } });
  assert.deepEqual(await saveMenuDraft(client(null), { menuId, baseRevision: 1, content: content({ theme: "X" }) }),
    { status: "ABORTED", reason: "INVALID_REQUEST" });
  assert.deepEqual(await createMenu(client(null), { organizationId: "x", idempotencyKey: "k" }), { status: "ABORTED", reason: "INVALID_REQUEST" });
  assert.equal(calls.length, 0);

  const saved = await saveMenuDraft(client({ outcome: "COMMITTED", menu: menuState() }), { menuId, baseRevision: 1, content: content() });
  assert.equal(saved.status, "CONFIRMED");
  assert.deepEqual(calls.at(-1), ["nfc_save_menu_draft", { menu_id: menuId, base_revision: 1, content: content() }]);
  assert.deepEqual(await saveMenuDraft(client({ outcome: "COMMITTED", menu: menuState({ draftRevision: 5 }) }), { menuId, baseRevision: 1, content: content() }),
    { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" }, "revisao inesperada");
  assert.deepEqual(await saveMenuDraft({ rpc: async () => { throw new Error("rede"); } }, { menuId, baseRevision: 1, content: content() }),
    { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" });

  const pubId = "4a000000-0000-4000-8000-000000000001";
  const published = { outcome: "COMMITTED", publicationId: pubId,
    menu: menuState({ publicationRevision: 1, currentPublicationId: pubId, scopeRevision: 3, identityRevision: 4, locationIdentityRevision: 2 }),
    current: { id: pubId, revision: 1, draftRevision: 2, scopeRevision: 3, identityRevision: 4, locationIdentityRevision: 2 } };
  const request = { menuId, baseDraftRevision: 2, basePublicationRevision: 0, baseScopeRevision: 3, baseIdentityRevision: 4,
    baseLocationIdentityRevision: 2, idempotencyKey: "menu-publish-1" };
  assert.equal((await publishMenu(client(published), request)).publicationId, pubId);
  assert.deepEqual(await publishMenu(client({ ...published, current: { ...published.current, draftRevision: 1 } }), request),
    { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" }, "publicou outra revisao do rascunho");
  assert.deepEqual(await publishMenu(client(null, { code: "PT423" }), request), { status: "ABORTED", reason: "DESTINATION_BLOCKED" });
  assert.equal(calls.at(-1)[1].base_scope_revision, 3, "alcance enviado ao banco");
  assert.deepEqual(await publishMenu(client({ ...published, current: { ...published.current, scopeRevision: 4 } }), request),
    { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" }, "publicou com outro alcance");
  assert.deepEqual(await publishMenu(client(published), { ...request, baseScopeRevision: -1 }), { status: "ABORTED", reason: "INVALID_REQUEST" });
  // M2.1: a identidade revisada e enviada e conferida na resposta; base 0 ou ausente nem chega ao banco.
  assert.equal(calls.at(-1)[1].base_identity_revision, 4, "identidade enviada ao banco");
  assert.deepEqual(await publishMenu(client({ ...published, current: { ...published.current, identityRevision: 3 } }), request),
    { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" }, "publicou outra identidade");
  for (const baseIdentityRevision of [0, undefined, 1.5]) {
    assert.deepEqual(await publishMenu(client(published), { ...request, baseIdentityRevision }), { status: "ABORTED", reason: "INVALID_REQUEST" });
  }
  // M2.2: o conjunto de substituicoes por unidade revisado (contador agregado) e enviado e conferido; 0 e valido.
  await publishMenu(client(published), request);
  assert.equal(calls.at(-1)[1].base_location_identity_revision, 2, "agregado das unidades enviado ao banco");
  assert.deepEqual(await publishMenu(client({ ...published, current: { ...published.current, locationIdentityRevision: 3 } }), request),
    { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" }, "publicou outro conjunto de unidades");
  for (const baseLocationIdentityRevision of [-1, undefined, 0.5]) {
    assert.deepEqual(await publishMenu(client(published), { ...request, baseLocationIdentityRevision }), { status: "ABORTED", reason: "INVALID_REQUEST" });
  }
  const replayOld = { ...published, outcome: "IDEMPOTENT_REPLAY", publicationId: "4a000000-0000-4000-8000-000000000000" };
  assert.equal((await publishMenu(client(replayOld), request)).outcome, "IDEMPOTENT_REPLAY", "replay informa a vigente");
});
