// Chamado apenas pelo harness local (test-rls-api.mjs). Incremento 08D.1: leituras do editor com JWT real e
// EQUIVALENCIA entre os impedimentos calculados pela aplicacao e a regra de publicacao do banco.
import assert from "node:assert/strict";
import { ensureMenuPhoto } from "./test-identity-fixture.mjs";
import { createMenu, newMenuIdempotencyKey, publishMenu, saveMenuDraft } from "../src/lib/nfc/menus.ts";
import { publishImpediments, readDraftStatus, readMenuScope } from "../src/lib/nfc/menu-editor.ts";
import { identityImpediments, readMenuIdentity } from "../src/lib/nfc/menu-identity-editor.ts";
import { blockDestination, newDestinationBlockKey } from "../src/lib/nfc/plate-blocks.ts";

export async function testNfcMenuEditorReads({ users, orgA, anonymous, sql }) {
  const client = users.a.client;
  const blocked = "https://bloq-equivalencia.example.com/";
  assert.equal((await blockDestination(users.admin.client, { organizationId: orgA, destinationUrl: blocked, idempotencyKey: newDestinationBlockKey(),
    reason: "Golpe reportado no destino" })).status, "CONFIRMED");
  const b = (position, title, destinationUrl, visible = true, type = "WEBSITE") => ({ position, type, title, destinationUrl, visible });
  const cases = [
    ["sem nome", null, [b(1, "Site", "https://ok.example.com/")]],
    ["sem botoes", "Loja", []],
    ["somente oculto", "Loja", [b(1, "Site", "https://ok.example.com/", false)]],
    ["oculto incompleto", "Loja", [b(1, "Site", "https://ok.example.com/"), b(2, null, null, false)]],
    ["visivel bloqueado", "Loja", [b(1, "Site", "https://ok.example.com/"), b(2, "Bloq", blocked)]],
    ["oculto bloqueado", "Loja", [b(1, "Site", "https://ok.example.com/"), b(2, "Bloq", blocked, false)]],
    ["completo", "Loja", [b(1, "Site", "https://ok.example.com/"), b(3, "Agenda", "https://agenda.example.com/", true, "SCHEDULING")]],
    ["completo sem foto", "Loja", [b(1, "Site", "https://ok.example.com/")], false],
  ];
  const outcomes = [];
  for (const [label, displayName, buttons, photo = true] of cases) {
    const menuId = (await createMenu(client, { organizationId: orgA, idempotencyKey: newMenuIdempotencyKey("create") })).menu.id;
    assert.equal((await saveMenuDraft(client, { menuId, baseRevision: 1, content: { displayName, description: null, theme: "LIGHT", buttons } })).status, "CONFIRMED", label);
    const status = await readDraftStatus(client, menuId);
    const scope = await readMenuScope(client, menuId);
    assert.equal(status.status, "OK"); assert.equal(scope.status, "OK");
    const baseIdentityRevision = photo ? ensureMenuPhoto(sql, menuId) : 1;
    const identity = await readMenuIdentity(client, menuId);
    assert.equal(identity.status, "OK");
    const impediments = [...publishImpediments(status.value.draft), ...identityImpediments(identity.value)];
    const result = await publishMenu(client, { menuId, baseDraftRevision: status.value.menu.draftRevision, basePublicationRevision: status.value.menu.publicationRevision,
      baseScopeRevision: scope.value.scopeRevision, baseIdentityRevision, baseLocationIdentityRevision: 0, idempotencyKey: newMenuIdempotencyKey("publish") });
    // Equivalencia: sem impedimento <=> o banco publica; com impedimento <=> o banco recusa (PT422/PT423).
    assert.equal(result.status === "CONFIRMED", impediments.length === 0, `${label}: ${JSON.stringify(impediments)} x ${JSON.stringify(result)}`);
    if (result.status !== "CONFIRMED") assert.ok(["NOT_PUBLISHABLE", "DESTINATION_BLOCKED"].includes(result.reason), label);
    outcomes.push(`${label}=${result.status === "CONFIRMED" ? "publica" : result.reason}`);
  }
  // Isolamento pela API real: outra empresa, sem vinculo e anonimo.
  const someMenu = (await createMenu(client, { organizationId: orgA, idempotencyKey: newMenuIdempotencyKey("create") })).menu.id;
  for (const user of ["b", "none"]) {
    assert.deepEqual(await readDraftStatus(users[user].client, someMenu), { status: "FORBIDDEN" }, user);
    assert.deepEqual(await readMenuScope(users[user].client, someMenu), { status: "FORBIDDEN" }, user);
  }
  for (const fn of ["nfc_menu_draft_status", "nfc_menu_scope"]) assert.equal((await anonymous.rpc(fn, { menu_id: someMenu })).error?.code, "42501", `anonimo: ${fn}`);
  assert.equal((await users.a.client.from("nfc_security_blocks").select("id")).data?.length ?? 0, 0, "CLIENTE sem leitura direta de bloqueios");
  console.log(`PASS leituras do editor 08D.1: equivalencia impedimentos x publicacao no banco (${outcomes.join(", ")}); B, sem vinculo e anonimo negados; CLIENTE sem acesso a tabela de bloqueios`);
}
