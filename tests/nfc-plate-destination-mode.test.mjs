import assert from "node:assert/strict";
import { test } from "node:test";
import { destinationErrorContext, initialDestinationMode } from "../src/lib/nfc/plate-destination-mode.ts";

test("o destino efetivamente publicado define o painel inicial", () => {
  assert.equal(initialDestinationMode({ currentMode: "MENU", errorContext: null, hasPublishedMenus: false }), "menu");
  assert.equal(initialDestinationMode({ currentMode: "DIRECT", errorContext: null, hasPublishedMenus: true }), "direct");
});

test("sem destino publicado: Menu Digital só quando existe menu publicado disponível", () => {
  assert.equal(initialDestinationMode({ currentMode: null, errorContext: null, hasPublishedMenus: true }), "menu");
  assert.equal(initialDestinationMode({ currentMode: null, errorContext: null, hasPublishedMenus: false }), "direct");
});

test("depois de um erro, o painel do fluxo que falhou continua aberto", () => {
  assert.equal(initialDestinationMode({ currentMode: "MENU", errorContext: "direct", hasPublishedMenus: true }), "direct");
  assert.equal(initialDestinationMode({ currentMode: "DIRECT", errorContext: "menu", hasPublishedMenus: true }), "menu");
  assert.equal(initialDestinationMode({ currentMode: null, errorContext: "menu", hasPublishedMenus: false }), "menu");
});

test("contexto de erro: feedback de falha e revisões vencidas apontam o fluxo certo", () => {
  const none = { directFailure: false, menuFailure: false, staleDirectReview: false, staleMenuReview: false };
  assert.equal(destinationErrorContext(none), null);
  assert.equal(destinationErrorContext({ ...none, directFailure: true }), "direct");
  assert.equal(destinationErrorContext({ ...none, staleDirectReview: true }), "direct");
  assert.equal(destinationErrorContext({ ...none, menuFailure: true }), "menu");
  assert.equal(destinationErrorContext({ ...none, staleMenuReview: true }), "menu");
});
