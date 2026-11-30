import assert from "node:assert/strict";
import { test } from "node:test";
import { editorBadges, fieldCounter, fieldId, firstErrorTarget, isInternalNavigation } from "../src/lib/nfc/menu-editor-ui.ts";
import { parseEditorPayload } from "../src/lib/nfc/menu-editor.ts";
import { menuTextLimits } from "../src/lib/nfc/menu-text.ts";

test("selos: nunca publicado, publicado igual, alterações pendentes e alterações não salvas", () => {
  const keys = (input) => editorBadges(input).map(b => b.key);
  assert.deepEqual(keys({ published: false, publishedDraftRevision: null, draftRevision: 3, dirty: false }), ["never"]);
  assert.deepEqual(keys({ published: true, publishedDraftRevision: 3, draftRevision: 3, dirty: false }), ["live"]);
  assert.deepEqual(keys({ published: true, publishedDraftRevision: 2, draftRevision: 3, dirty: false }), ["live", "pending"]);
  assert.deepEqual(keys({ published: true, publishedDraftRevision: 3, draftRevision: 3, dirty: true }), ["live", "dirty"]);
  assert.deepEqual(editorBadges({ published: false, publishedDraftRevision: null, draftRevision: 1, dirty: true }).map(b => b.label),
    ["Nunca publicado", "Alterações não salvas"]);
});

test("ids de campo estáveis por chave de linha", () => {
  assert.equal(fieldId("displayName"), "menu-name");
  assert.equal(fieldId("description"), "menu-description");
  assert.equal(fieldId("theme"), "menu-theme");
  assert.equal(fieldId("title", 7), "button-7-title");
  assert.equal(fieldId("destinationUrl", 7), "button-7-url");
  assert.equal(fieldId("type", 7), "button-7-type");
});

test("primeiro campo inválido: identidade antes de botões, botões por posição e campo", () => {
  const keys = [10, 11, 12];
  assert.equal(firstErrorTarget([], keys), null);
  assert.deepEqual(firstErrorTarget([{ field: "title", index: 2 }, { field: "displayName" }], keys), { id: "menu-name", row: null });
  assert.deepEqual(firstErrorTarget([{ field: "destinationUrl", index: 1 }, { field: "title", index: 1 }, { field: "title", index: 2 }], keys),
    { id: "button-11-title", row: 1 });
  assert.deepEqual(firstErrorTarget([{ field: "description" }, { field: "theme" }], keys), { id: "menu-description", row: null });
  // Erro genérico (lista inválida, revisão inválida): vai para o resumo de erros.
  assert.deepEqual(firstErrorTarget([{ field: "buttons" }], keys), { id: "editor-errors", row: null });
  // Índice sem linha correspondente (linha removida depois do erro): resumo.
  assert.deepEqual(firstErrorTarget([{ field: "title", index: 9 }], keys), { id: "editor-errors", row: null });
});

// Equivalência com o servidor: o contador usa exatamente prepareMenuText/menuTextLength/isMenuText, e
// "valid" precisa coincidir com a decisão de parseEditorPayload para o mesmo texto.
const samples = [
  "", "   ", "Café", "  Café Exemplo  ", "Café", "a".repeat(80), "a".repeat(81), " ".repeat(3) + "a".repeat(80) + "\t",
  "👨‍👩‍👧‍👦 Família", "🇧🇷".repeat(20), "🇧🇷".repeat(21), "Nome​com zero-width", "Linha\nquebrada", "Nome com nbsp",
  " Nome com nbsp na ponta ", "Texto‮RTL", "ã".normalize("NFD").repeat(80), "ã".normalize("NFD").repeat(81),
];
test("contador do nome equivale ao servidor (Unicode, NFC e pontas)", () => {
  for (const value of samples) {
    const counter = fieldCounter(value, menuTextLimits.displayName);
    const server = parseEditorPayload(JSON.stringify({ displayName: value, description: "", theme: "LIGHT", buttons: [] }));
    const serverInvalid = "errors" in server && server.errors.some(e => e.field === "displayName");
    assert.equal(counter.valid, !serverInvalid, `valid para ${JSON.stringify(value)}`);
    assert.equal(counter.limit, 80);
  }
  assert.equal(fieldCounter("  Café  ", 80).count, 4, "pontas não contam");
  assert.equal(fieldCounter("Café", 80).count, 4, "NFC: e + acento combinável vira um ponto");
  assert.equal(fieldCounter("👨‍👩‍👧‍👦", 80).count, 7, "emoji composto conta pontos de código");
  assert.equal(fieldCounter("a".repeat(81), 80).over, true);
  assert.equal(fieldCounter("a".repeat(80), 80).over, false);
  assert.equal(fieldCounter("", 80).count, 0);
});
test("contadores de descrição e título equivalem ao servidor", () => {
  for (const value of samples.concat(["b".repeat(160), "b".repeat(161), "c".repeat(40), "c".repeat(41)])) {
    const description = parseEditorPayload(JSON.stringify({ displayName: "", description: value, theme: "LIGHT", buttons: [] }));
    assert.equal(fieldCounter(value, menuTextLimits.description).valid, !("errors" in description && description.errors.some(e => e.field === "description")));
    const title = parseEditorPayload(JSON.stringify({ displayName: "", description: "", theme: "LIGHT",
      buttons: [{ type: "WEBSITE", title: value, destinationUrl: "", visible: true }] }));
    assert.equal(fieldCounter(value, menuTextLimits.buttonTitle).valid, !("errors" in title && title.errors.some(e => e.field === "title")));
  }
});

test("navegação protegida: só links internos comuns, sem modificadores nem exceções", () => {
  const base = { href: "/app", origin: "http://localhost:3000", currentPath: "/app/nfc/menus/1", target: null, download: false,
    button: 0, modifier: false, guard: null };
  assert.equal(isInternalNavigation(base), true);
  assert.equal(isInternalNavigation({ ...base, href: "http://localhost:3000/app/nfc" }), true);
  assert.equal(isInternalNavigation({ ...base, href: "https://outro.example.com/" }), false, "externo: beforeunload cuida");
  assert.equal(isInternalNavigation({ ...base, href: "#conteudo" }), false, "âncora na mesma página");
  assert.equal(isInternalNavigation({ ...base, href: "/app/nfc/menus/1#previa" }), false, "mesma página com âncora");
  assert.equal(isInternalNavigation({ ...base, target: "_blank" }), false);
  assert.equal(isInternalNavigation({ ...base, target: "_self" }), true);
  assert.equal(isInternalNavigation({ ...base, download: true }), false);
  assert.equal(isInternalNavigation({ ...base, modifier: true }), false, "Ctrl/Cmd/Shift/Alt abrem em outra aba");
  assert.equal(isInternalNavigation({ ...base, button: 1 }), false, "botão do meio");
  assert.equal(isInternalNavigation({ ...base, guard: "skip" }), false, "descartar ou abrir em nova aba");
  assert.equal(isInternalNavigation({ ...base, href: "mailto:x@example.com" }), false);
  assert.equal(isInternalNavigation({ ...base, href: null }), false);
});
