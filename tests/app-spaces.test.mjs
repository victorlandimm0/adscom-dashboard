import assert from "node:assert/strict";
import { test } from "node:test";
import { activeSection, activeSpace, spaces } from "../src/lib/dashboard/spaces.ts";

test("Espaços: cada rota acende o espaço certo, inclusive nas subpáginas", () => {
  assert.equal(activeSpace("/app"), "overview");
  for (const path of ["/app/presenca", "/app/avaliacoes", "/app/relatorios"]) assert.equal(activeSpace(path), "intelligence");
  assert.equal(activeSpace("/app/nfc"), "nfc");
  assert.equal(activeSpace("/app/nfc/menus/abc/publicar"), "nfc");
  assert.equal(activeSpace("/app/agent"), "agent");
  assert.equal(activeSpace("/app/solutions"), "solutions");
});

test("Espaços: rota fora dos espaços não acende nenhum (nem prefixo parecido)", () => {
  assert.equal(activeSpace("/app/configuracoes"), null);
  assert.equal(activeSpace("/app/nfcx"), null);
  assert.equal(activeSpace("/admin"), null);
});

test("Espaços: só Agent e Solutions são futuros; Inteligência tem as três seções", () => {
  assert.deepEqual(spaces.filter(space => space.soon).map(space => space.id), ["agent", "solutions"]);
  assert.deepEqual(spaces.find(space => space.id === "intelligence").sections.map(section => section.href), ["/app/presenca", "/app/avaliacoes", "/app/relatorios"]);
});

test("Espaços: NFC tem as seis seções na ordem das abas, com Pix e Wi-Fi", () => {
  const nfc = spaces.find(space => space.id === "nfc");
  assert.deepEqual(nfc.sections.map(section => section.href), ["/app/nfc", "/app/nfc/menus", "/app/nfc/pix", "/app/nfc/wifi", "/app/nfc/metricas", "/app/nfc/loja"]);
  assert.equal(activeSpace("/app/nfc/pix/abc"), "nfc");
  assert.equal(activeSpace("/app/nfc/wifi"), "nfc");
  assert.equal(activeSection("/app/nfc/pix/abc", nfc), "/app/nfc/pix");
  assert.equal(activeSection("/app/nfc/wifi", nfc), "/app/nfc/wifi");
  assert.equal(activeSection("/app/nfc/menus/x/publicar", nfc), "/app/nfc/menus");
});
