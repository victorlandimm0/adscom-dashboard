// Chamado apenas pelo harness local (test-rls-api.mjs). M3.0: identidade LEITORA pela API REAL do Storage e resolvedor
// pela conexao REAL do executor. Imagens reais (processadas, gravadas pelo gravador e registradas); a leitora so baixa
// objetos referenciados pela publicacao VIGENTE e e revogada na hora na republicacao. Nenhuma service_role.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import sharp from "sharp";
import { createUploadGate, uploadIdentityImage } from "../src/lib/nfc/identity-upload.ts";
import { createIdentityWriter, userUploadDeps } from "../src/lib/nfc/identity-upload-supabase.ts";
import { createMenu, newMenuIdempotencyKey, publishMenu, saveMenuDraft } from "../src/lib/nfc/menus.ts";
import { saveLocationIdentity, saveMenuIdentity } from "../src/lib/nfc/menu-identity-editor.ts";
import { configurePlateMenu, newPlateMenuIdempotencyKey } from "../src/lib/nfc/plate-menu-configuration.ts";
import { activatePlate, newActivationKey } from "../src/lib/nfc/plate-lifecycle.ts";

const apiUrl = "http://127.0.0.1:54321";
const bucket = "nfc-identity-masters";

export async function testNfcIdentityReader({ users, orgA, orgB, key, sql, userIds, runId, executorUrl }) {
  const newUser = async (name) => {
    const client = createClient(apiUrl, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
    const signUp = await client.auth.signUp({ email: `rls-${runId}-${name}@example.test`, password: `${randomBytes(24).toString("base64url")}aA!9` });
    assert.equal(signUp.error, null, `Criacao de ${name} falhou`);
    userIds.push(signUp.data.user.id);
    return { client, id: signUp.data.user.id, token: signUp.data.session.access_token };
  };
  const writer = await newUser("m30-writer");
  sql(`insert into nfc_private.identity_storage_writers(user_id) values ('${writer.id}');`);
  const reader = await newUser("m30-reader");
  sql(`insert into nfc_private.identity_storage_readers(user_id) values ('${reader.id}');`);
  const admin = users.admin.client;
  const location = randomUUID();
  sql(`insert into public.locations(id, organization_id, name) values ('${location}','${orgA}','M30 API Unidade');`);
  const deps = { gate: createUploadGate({ maxGlobal: 2, maxPerUser: 1 }), writer: async () => createIdentityWriter(writer.client), ...userUploadDeps(admin) };
  const image = async (color, kind = "PROFILE") => {
    const result = await uploadIdentityImage(deps, { userId: users.admin.id, organizationId: orgA, kind,
      file: new Uint8Array(await sharp({ create: { width: 600, height: 400, channels: 3, background: color } }).jpeg().toBuffer()) });
    assert.equal(result.status, "CONFIRMED", JSON.stringify(result));
    return result.asset.id;
  };
  const path = (assetId) => `${orgA}/${assetId}/master.webp`;
  const download = (token, objectPath) => fetch(`${apiUrl}/storage/v1/object/authenticated/${bucket}/${objectPath}`, { headers: { apikey: key, Authorization: `Bearer ${token}` } });
  const executor = new pg.Client({ connectionString: executorUrl });
  let menuId = null;
  try {
    const photo = await image("#1558c9"), cover = await image("#030407", "COVER"), unitPhoto = await image("#d4ff24"), draftOnly = await image("#ffffff");
    // Orfao: gravado pelo gravador e nunca registrado.
    const orphan = `${orgA}/${randomUUID()}/master.webp`;
    const orphanBytes = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#000" } }).webp().toBuffer();
    assert.equal((await writer.client.storage.from(bucket).upload(orphan, orphanBytes, { contentType: "image/webp", upsert: false })).error, null);

    menuId = (await createMenu(admin, { organizationId: orgA, idempotencyKey: newMenuIdempotencyKey("create") })).menu.id;
    assert.equal((await saveMenuDraft(admin, { menuId, baseRevision: 1, content: { displayName: "M30 API", description: null, theme: "DARK",
      buttons: [{ position: 1, type: "WEBSITE", title: "Site", destinationUrl: "https://m30-api.example.com/", visible: true }] } })).status, "CONFIRMED");
    const framing = { focusX: 0.5, focusY: 0.5, zoom: 1 };
    assert.equal((await saveMenuIdentity(admin, { menuId, baseRevision: 1, identity: { profile: { assetId: photo, framing }, cover: { assetId: cover, framing } } })).status, "CONFIRMED");
    assert.equal((await saveLocationIdentity(admin, { menuId, draft: { locationId: location, revision: 0,
      profile: { mode: "REPLACE", image: { assetId: unitPhoto, framing } }, cover: { mode: "HIDE" } } })).status, "CONFIRMED");
    const published = await publishMenu(admin, { menuId, baseDraftRevision: 2, basePublicationRevision: 0, baseScopeRevision: 0, baseIdentityRevision: 2,
      baseLocationIdentityRevision: 1, idempotencyKey: newMenuIdempotencyKey("publish") });
    assert.equal(published.status, "CONFIRMED");
    // Rascunho muda depois (imagem so do rascunho).
    assert.equal((await saveMenuIdentity(admin, { menuId, baseRevision: 2, identity: { profile: { assetId: draftOnly, framing }, cover: null } })).status, "CONFIRMED");

    // ===== Leitora pela API real do Storage =====
    for (const [label, assetId] of [["foto padrao", photo], ["capa padrao", cover], ["foto da unidade", unitPhoto]]) {
      assert.equal((await download(reader.token, path(assetId))).status, 200, `leitora baixa ${label} publicada`);
    }
    for (const [label, objectPath] of [["imagem so do rascunho", path(draftOnly)], ["orfao", orphan]]) {
      assert.notEqual((await download(reader.token, objectPath)).status, 200, `leitora NAO baixa ${label}`);
    }
    const listed = await fetch(`${apiUrl}/storage/v1/object/list/${bucket}`, { method: "POST", headers: { apikey: key, Authorization: `Bearer ${reader.token}`,
      "Content-Type": "application/json" }, body: JSON.stringify({ prefix: `${orgA}/` }) });
    const names = (await listed.json()).map((item) => item.name ?? item.id);
    assert.ok(!JSON.stringify(names).includes(draftOnly) && !JSON.stringify(names).includes(orphan.split("/")[1]), "listagem nao revela rascunho nem orfao");
    const upload = await reader.client.storage.from(bucket).upload(`${orgA}/${randomUUID()}/master.webp`, orphanBytes, { contentType: "image/webp" });
    assert.ok(upload.error, "leitora nao grava");
    await reader.client.storage.from(bucket).remove([path(photo)]);
    assert.equal(sql(`select count(*) from storage.objects where name='${path(photo)}';`).trim(), "1", "leitora nao apaga");
    const move = await fetch(`${apiUrl}/storage/v1/object/move`, { method: "POST", headers: { apikey: key, Authorization: `Bearer ${reader.token}`,
      "Content-Type": "application/json" }, body: JSON.stringify({ bucketId: bucket, sourceKey: path(photo), destinationKey: `${orgB}/${randomUUID()}/master.webp` }) });
    assert.ok(!move.ok && sql(`select count(*) from storage.objects where name='${path(photo)}';`).trim() === "1", "leitora nao move");
    for (const table of ["organizations", "nfc_menus", "nfc_menu_publications", "nfc_identity_assets", "locations"]) {
      const rows = await reader.client.from(table).select("*");
      assert.ok(rows.error || rows.data.length === 0, `leitora nao le ${table}`);
    }
    assert.equal((await admin.from("organization_members").insert({ organization_id: orgA, user_id: reader.id })).error?.code, "23514", "leitora nao recebe vinculo");
    const bToken = (await users.b.client.auth.getSession()).data.session.access_token;
    assert.notEqual((await download(bToken, path(photo))).status, 200, "B nao baixa a imagem de A");
    console.log("PASS identidade M3.0 leitora: baixa so imagens da publicacao vigente (padrao, capa e unidade); nao baixa rascunho/orfao; nao lista, grava, apaga, move nem le tabelas; sem vinculo");

    // ===== Executor pela conexao real: identidade so do publicado e funcao de imagem =====
    const plate = (code, withLocation) => {
      const id = sql(`insert into public.nfc_plates(organization_id, public_code, status, created_by, location_id)
        values ('${orgA}','${code}','PREPARED','${users.admin.id}',${withLocation ? `'${location}'` : "null"}) returning id;`).trim().split("\n")[0];
      return id;
    };
    const codeUnit = randomBytes(16).toString("base64url"), codeDefault = randomBytes(16).toString("base64url");
    for (const [code, withLocation] of [[codeUnit, true], [codeDefault, false]]) {
      const plateId = plate(code, withLocation);
      assert.equal((await configurePlateMenu(admin, { plateId, baseRevision: 0, menuId, idempotencyKey: newPlateMenuIdempotencyKey() })).status, "CONFIRMED");
      assert.equal((await activatePlate(admin, { plateId, expectedStatus: "PREPARED", baseConfigurationRevision: 1, idempotencyKey: newActivationKey() })).status, "CONFIRMED");
    }
    await executor.connect();
    const resolve = async (code) => (await executor.query("select nfc_private.resolve_plate($1) as d", [code])).rows[0].d;
    const imageOf = async (code, part, version) => (await executor.query("select nfc_private.resolve_plate_identity_image($1,$2,$3) as d", [code, part, version])).rows[0].d;
    const sha = (assetId) => sql(`select content_sha256 from public.nfc_identity_assets where id='${assetId}';`).trim();
    const unitDecision = await resolve(codeUnit), defaultDecision = await resolve(codeDefault);
    assert.deepEqual([unitDecision.menu.identity.profile.version, unitDecision.menu.identity.cover], [sha(unitPhoto).slice(0, 16), null], "placa da unidade: foto propria, capa oculta");
    assert.deepEqual([defaultDecision.menu.identity.profile.version, defaultDecision.menu.identity.cover.version], [sha(photo).slice(0, 16), sha(cover).slice(0, 16)],
      "placa sem unidade: padrao publicado (nunca a imagem do rascunho)");
    assert.ok(!JSON.stringify(unitDecision).includes(orgA) && !JSON.stringify(unitDecision).includes(unitPhoto), "sem IDs na decisao publica");
    assert.equal((await imageOf(codeUnit, "PROFILE", sha(unitPhoto).slice(0, 16))).object, path(unitPhoto));
    assert.equal(await imageOf(codeDefault, "PROFILE", sha(draftOnly).slice(0, 16)), null, "imagem do rascunho nunca e entregue");
    for (const text of ["select count(*) from storage.objects", "select count(*) from public.nfc_identity_assets", `select nfc_private.resolve_plate_effective('${codeUnit}')`]) {
      await assert.rejects(executor.query(text), (error) => error.code === "42501", text);
    }
    // Republicacao: a unidade volta a herdar; a imagem da unidade deixa de ser entregue e de ser lida pela leitora.
    assert.equal((await saveLocationIdentity(admin, { menuId, draft: { locationId: location, revision: 1, profile: { mode: "INHERIT" }, cover: { mode: "INHERIT" } } })).status, "CONFIRMED");
    const scope = Number(sql(`select scope_revision from public.nfc_menus where id='${menuId}';`).trim());
    assert.equal((await publishMenu(admin, { menuId, baseDraftRevision: 2, basePublicationRevision: 1, baseScopeRevision: scope, baseIdentityRevision: 3,
      baseLocationIdentityRevision: 2, idempotencyKey: newMenuIdempotencyKey("publish") })).status, "CONFIRMED");
    assert.equal(await imageOf(codeUnit, "PROFILE", sha(unitPhoto).slice(0, 16)), null, "republicacao: imagem anterior revogada na hora");
    assert.notEqual((await download(reader.token, path(unitPhoto))).status, 200, "leitora perde o acesso na hora");
    assert.equal((await download(reader.token, path(draftOnly))).status, 200, "nova foto publicada passa a ser lida");
    console.log("PASS identidade M3.0 executor: identidade efetiva por unidade e padrao so do publicado; imagem do rascunho nunca entregue; sem leitura direta; republicacao revoga na hora (resolvedor e leitora)");
  } finally {
    await executor.end().catch(() => undefined);
    reader.client.auth.stopAutoRefresh(); writer.client.auth.stopAutoRefresh();
    if (menuId) {
      sql(`begin; alter table public.nfc_menus disable trigger nfc_menus_guard;
        alter table public.nfc_menu_publications disable trigger nfc_menu_publications_immutable;
        alter table public.nfc_menu_publication_buttons disable trigger nfc_menu_publication_buttons_immutable;
        alter table public.nfc_menu_publication_location_identities disable trigger nfc_menu_publication_location_identities_immutable;
        alter table public.nfc_menu_location_identities disable trigger nfc_menu_location_identities_guard;
        -- Placas, configuracoes e transicoes destas empresas: limpeza final do harness.
        update public.nfc_menus set current_publication_id=null, publication_revision=0, profile_asset_id=null, profile_focus_x=null, profile_focus_y=null, profile_zoom=null,
          cover_asset_id=null, cover_focus_x=null, cover_focus_y=null, cover_zoom=null where id='${menuId}';
        delete from public.nfc_menu_publication_location_identities where publication_id in (select id from public.nfc_menu_publications where menu_id='${menuId}');
        delete from public.nfc_menu_location_identities where menu_id='${menuId}';
        delete from public.nfc_menu_publication_buttons where publication_id in (select id from public.nfc_menu_publications where menu_id='${menuId}');
        delete from public.nfc_menu_publications where menu_id='${menuId}';
        alter table public.nfc_menu_location_identities enable trigger nfc_menu_location_identities_guard;
        alter table public.nfc_menu_publication_location_identities enable trigger nfc_menu_publication_location_identities_immutable;
        alter table public.nfc_menu_publication_buttons enable trigger nfc_menu_publication_buttons_immutable;
        alter table public.nfc_menu_publications enable trigger nfc_menu_publications_immutable;
        alter table public.nfc_menus enable trigger nfc_menus_guard; commit;`);
    }
    sql(`delete from public.nfc_identity_assets where organization_id='${orgA}'
      and master_object in (select name from storage.objects where bucket_id='${bucket}' and owner_id='${writer.id}');`);
    const leftovers = sql(`select name from storage.objects where bucket_id='${bucket}' and owner_id='${writer.id}';`).trim().split("\n").filter(Boolean);
    if (leftovers.length) await writer.client.storage.from(bucket).remove(leftovers);
    assert.equal(sql(`select count(*) from storage.objects where bucket_id='${bucket}' and owner_id='${writer.id}';`).trim(), "0", "Limpeza do M3.0 incompleta");
  }
}
