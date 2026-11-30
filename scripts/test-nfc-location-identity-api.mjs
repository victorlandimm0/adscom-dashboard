// Chamado apenas pelo harness local (test-rls-api.mjs). M2.2: snapshot por unidade pela API REAL com JWTs de usuarios
// comuns: leitura isolada por empresa, nenhuma escrita direta, publicacao de varias unidades e agregado confirmado.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { ensureMenuPhoto, locationIdentityBase } from "./test-identity-fixture.mjs";
import { createMenu, newMenuIdempotencyKey, publishMenu, saveMenuDraft } from "../src/lib/nfc/menus.ts";
import { readMenuIdentity, saveLocationIdentity } from "../src/lib/nfc/menu-identity-editor.ts";

export async function testNfcLocationIdentityApi({ users, orgA, anonymous, sql }) {
  const client = users.a.client;
  const units = [randomUUID(), randomUUID(), randomUUID()];
  for (const [index, id] of units.entries()) sql(`insert into public.locations(id, organization_id, name) values ('${id}','${orgA}','API M22 ${index}');`);
  const menuId = (await createMenu(client, { organizationId: orgA, idempotencyKey: newMenuIdempotencyKey("create") })).menu.id;
  assert.equal((await saveMenuDraft(client, { menuId, baseRevision: 1, content: { displayName: "API M22", description: null, theme: "LIGHT",
    buttons: [{ position: 1, type: "WEBSITE", title: "Site", destinationUrl: "https://api-m22.example.com/", visible: true }] } })).status, "CONFIRMED");
  const identityBase = ensureMenuPhoto(sql, menuId);
  const photo = sql(`select profile_asset_id from public.nfc_menus where id='${menuId}';`).trim();
  // Unidade 0: foto propria (a mesma imagem registrada, enquadramento proprio); 1: capa oculta; 2: herda tudo (sem linha publicada).
  const drafts = [
    { locationId: units[0], revision: 0, profile: { mode: "REPLACE", image: { assetId: photo, framing: { focusX: 0.1, focusY: 0.9, zoom: 2 } } }, cover: { mode: "INHERIT" } },
    { locationId: units[1], revision: 0, profile: { mode: "INHERIT" }, cover: { mode: "HIDE" } },
    { locationId: units[2], revision: 0, profile: { mode: "INHERIT" }, cover: { mode: "INHERIT" } },
  ];
  for (const draft of drafts) assert.equal((await saveLocationIdentity(client, { menuId, draft })).status, "CONFIRMED");
  assert.deepEqual(await saveLocationIdentity(client, { menuId, draft: drafts[1] }), { status: "ABORTED", reason: "CONFLICT" }, "base da unidade desatualizada");
  const identity = await readMenuIdentity(client, menuId);
  assert.equal(identity.status, "OK");
  assert.equal(identity.value.locationIdentityRevision, 3);
  assert.equal(locationIdentityBase(sql, menuId), 3);
  const publish = (baseLocationIdentityRevision) => publishMenu(client, { menuId, baseDraftRevision: 2, basePublicationRevision: 0, baseScopeRevision: 0,
    baseIdentityRevision: identityBase, baseLocationIdentityRevision, idempotencyKey: newMenuIdempotencyKey("publish") });
  assert.deepEqual(await publish(2), { status: "ABORTED", reason: "REVISION_CONFLICT" }, "agregado desatualizado");
  const published = await publish(3);
  assert.equal(published.status, "CONFIRMED");
  assert.equal(published.menu.locationIdentityRevision, 3);
  const rows = await client.from("nfc_menu_publication_location_identities").select("location_id, profile_mode, cover_mode, profile_zoom")
    .eq("publication_id", published.publicationId).order("location_id");
  assert.equal(rows.error, null);
  assert.deepEqual(rows.data.map((r) => `${r.location_id}:${r.profile_mode}:${r.cover_mode}`).sort(),
    [`${units[0]}:REPLACE:INHERIT`, `${units[1]}:INHERIT:HIDE`].sort(), "somente substituicoes efetivas publicadas");
  console.log("PASS identidade M2.2 API: 3 unidades no rascunho (propria, oculta, herda) -> 2 linhas publicadas; agregado desatualizado recusado");

  // Isolamento e somente leitura pela API.
  for (const user of ["b", "none"]) {
    const other = await users[user].client.from("nfc_menu_publication_location_identities").select("location_id").eq("publication_id", published.publicationId);
    assert.deepEqual([other.error, other.data], [null, []], user);
  }
  const anon = await anonymous.from("nfc_menu_publication_location_identities").select("location_id");
  assert.equal(anon.error?.code, "42501", "anonimo sem acesso");
  const insert = await client.from("nfc_menu_publication_location_identities").insert({ organization_id: orgA, publication_id: published.publicationId,
    location_id: units[2], location_revision: 1, profile_mode: "INHERIT", profile_asset_id: photo, profile_focus_x: 0.5, profile_focus_y: 0.5, profile_zoom: 1,
    cover_mode: "HIDE" });
  assert.equal(insert.error?.code, "42501", "sem escrita direta");
  const update = await client.from("nfc_menu_publication_location_identities").update({ cover_mode: "INHERIT" }).eq("publication_id", published.publicationId).select("location_id");
  assert.ok(update.error?.code === "42501" || (update.data ?? []).length === 0, "sem alteracao direta");
  const remove = await client.from("nfc_menu_publication_location_identities").delete().eq("publication_id", published.publicationId).select("location_id");
  assert.ok(remove.error?.code === "42501" || (remove.data ?? []).length === 0, "sem exclusao direta");
  assert.equal(sql(`select count(*) from public.nfc_menu_publication_location_identities where publication_id='${published.publicationId}';`).trim(), "2");
  const foreign = await users.b.client.rpc("nfc_save_menu_location_identity", { menu_id: menuId, location_id: units[2], base_revision: 1,
    content: { profile: { mode: "INHERIT" }, cover: { mode: "HIDE" } } });
  assert.equal(foreign.error?.code, "42501", "B nao altera unidade de A");
  console.log("PASS identidade M2.2 API: B, sem vinculo e anonimo isolados; nenhuma escrita direta no snapshot por unidade; B nao altera unidade de A");
}
