// Somente fixtures do harness local (08F.3). Wi-Fi por unidade pelo servidor real (next start): Dashboard (lista, rascunho
// cifrado, recusa de senha invalida, previa com aviso, publicacao com confirmacao), isolamento entre empresas, pagina
// publica da placa (SEM dados da rede no HTML), endpoint POST (mesma origem, versao, 409 apos nova publicacao) e
// desativacao. Dados FICTICIOS.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ensureMenuPhoto } from "./test-identity-fixture.mjs";
import { configurePlateMenu, newPlateMenuIdempotencyKey } from "../src/lib/nfc/plate-menu-configuration.ts";
import { activatePlate, newActivationKey } from "../src/lib/nfc/plate-lifecycle.ts";
import { wifiQrMatrix } from "../src/lib/nfc/wifi.ts";

const origin = "http://127.0.0.1:3106";
const ssid = "Visitantes; A";
const passA = "SenhaFicticiaA1";
const passA2 = "SenhaFicticiaA2";

export async function testNfcWifiUi({ users, orgA, orgB, sql, login, formFields, choose }) {
  const admin = users.admin.client;
  const menuIds = [];
  const plateCodes = [];
  const locations = [];
  const post = (browser, path, fields, values = {}) => {
    const form = new FormData();
    for (const [key, value] of fields) form.set(key, value);
    for (const [key, value] of Object.entries(values)) form.set(key, value);
    return browser.request(path, form);
  };
  const plain = (html) => html.replaceAll("<!-- -->", "");
  const wifiPost = (code, body, headers = {}) => fetch(`${origin}/p/${code}/wifi`, { method: "POST", body: JSON.stringify(body),
    headers: { origin, "content-type": "application/json", ...headers } });
  try {
    const locA = sql(`insert into public.locations(organization_id, name) values ('${orgA}','Unidade Wifi A') returning id;`).trim().split("\n")[0];
    const locB = sql(`insert into public.locations(organization_id, name) values ('${orgB}','Unidade Wifi B') returning id;`).trim().split("\n")[0];
    locations.push(locA, locB);
    const client = await login(users.a);
    await choose(client, orgA);

    // ===== Lista por unidade e isolamento =====
    const list = plain((await client.request("/app/nfc/wifi")).html);
    assert.ok(list.includes("Unidade Wifi A") && !list.includes("Unidade Wifi B") && list.includes("Não configurado"), "lista so da empresa atual");
    assert.ok(list.includes('href="/app/nfc/wifi"') && list.includes(">Wi-Fi<"), "aba Wi-Fi");
    assert.ok(plain((await client.request(`/app/nfc/wifi/${locB}`)).html).includes("Unidade indisponível nesta empresa."), "unidade de outra empresa");
    const path = `/app/nfc/wifi/${locA}`;
    const page = await client.request(path);
    assert.equal(page.response.status, 200);
    assert.ok(plain(page.html).includes("Qualquer pessoa que abrir o menu desta unidade poderá ver"), "aviso de exposicao da senha");
    const fields = formFields(page.html, 'name="base_revision"');

    // ===== Rascunho: senha invalida recusada; valida cifrada =====
    const values = { location_id: locA, base_revision: "0", security: "WPA", ssid, password: "curta", enabled: "on" };
    const refused = await post(client, path, fields, values);
    assert.equal(refused.response.status, 200);
    assert.ok(plain(refused.html).includes("Senha: de 8 a 63 caracteres"), "senha curta recusada");
    assert.equal(sql(`select count(*) from public.nfc_location_wifi_drafts where location_id='${locA}';`).trim(), "0");
    const saved = await post(client, path, fields, { ...values, password: passA });
    assert.ok(plain(saved.html).includes("Rascunho salvo."));
    assert.equal(sql(`select draft_revision||':'||security||':'||(envelope::text like '%Visitantes%' or envelope::text like '%SenhaFicticia%') from public.nfc_location_wifi_drafts where location_id='${locA}';`).trim(),
      "1:WPA:false", "rascunho revisao 1, dados cifrados (SSID e senha ausentes em claro)");
    console.log("PASS 08F.3 Dashboard: aba e lista por unidade da empresa atual, unidade alheia indisponivel, aviso de exposicao, senha invalida recusada, rascunho cifrado");

    // ===== Previa autenticada e publicacao confirmada =====
    const reviewed = plain((await client.request(path)).html);
    assert.ok(reviewed.includes(`d="${wifiQrMatrix({ security: "WPA", ssid, password: passA }).d}"`), "previa com o QR do rascunho");
    assert.ok(reviewed.includes('data-testid="wifi-preview-ssid">Visitantes; A<'));
    assert.ok(reviewed.includes("Nunca publicado") && reviewed.includes('data-testid="wifi-publish"'));
    const publishFields = formFields(reviewed, 'name="base_publication_revision"');
    publishFields.delete("confirmation");
    const noConfirm = await post(client, path, publishFields);
    assert.equal(new URL(noConfirm.response.headers.get("location"), origin).search, "?status=confirmation-required");
    const published = await post(client, path, publishFields, { confirmation: "confirm" });
    assert.equal(new URL(published.response.headers.get("location"), origin).search, "?status=published");
    assert.equal(sql(`select version_number||':'||enabled from public.nfc_location_wifi_versions where location_id='${locA}';`).trim(), "1:true");
    const b = users.b.client;
    assert.equal((await b.from("nfc_location_wifi_drafts").select("location_id")).data.length, 0, "B nao le rascunhos de A");
    assert.equal((await b.from("nfc_location_wifi_versions").select("id")).data.length, 0, "B nao le versoes de A");
    assert.equal((await b.rpc("nfc_publish_location_wifi", { location_id: locA, base_draft_revision: 1, base_publication_revision: 1,
      idempotency_key: "wifi-b-tentativa" })).error?.code, "42501", "B nao publica para A");
    console.log("PASS 08F.3 publicacao: previa autenticada com o QR, confirmacao exigida, versao 1; empresa B sem leitura nem escrita");

    // ===== Placa da unidade: pagina publica (sem dados) e endpoint =====
    const list2 = await client.request("/app/nfc/menus");
    const created = await post(client, "/app/nfc/menus", formFields(list2.html, 'name="idempotency_key"'));
    const menuId = new URL(created.response.headers.get("location"), origin).pathname.split("/").pop();
    menuIds.push(menuId);
    ensureMenuPhoto(sql, menuId);
    const menuPath = `/app/nfc/menus/${menuId}`;
    await post(client, menuPath, formFields((await client.request(menuPath)).html, 'name="content"'), { base_revision: "1",
      content: JSON.stringify({ displayName: "Café Wifi", description: "", theme: "LIGHT", buttons: [{ type: "WEBSITE", title: "Site", destinationUrl: "https://site.example.com/", visible: true }] }) });
    const menuReview = await client.request(`${menuPath}/publicar`);
    assert.equal((await post(client, `${menuPath}/publicar`, formFields(menuReview.html, 'name="base_scope_revision"'), { confirmation: "confirm" })).response.status, 303);
    const code = randomBytes(16).toString("base64url");
    const plateId = sql(`insert into public.nfc_plates(organization_id, location_id, public_code, status, created_by) values ('${orgA}','${locA}','${code}','PREPARED','${users.admin.id}') returning id;`).trim().split("\n")[0];
    plateCodes.push(code);
    assert.equal((await configurePlateMenu(admin, { plateId, baseRevision: 0, menuId, idempotencyKey: newPlateMenuIdempotencyKey() })).status, "CONFIRMED");
    assert.equal((await activatePlate(admin, { plateId, expectedStatus: "PREPARED", baseConfigurationRevision: 1, idempotencyKey: newActivationKey() })).status, "CONFIRMED");
    const publicPage = await fetch(`${origin}/p/${code}`);
    const html = await publicPage.text();
    assert.equal(publicPage.status, 200);
    assert.match(publicPage.headers.get("content-security-policy"), /script-src 'nonce-[^']+'; connect-src 'self'; base-uri/);
    assert.ok(html.includes(`data-wifi="/p/${code}/wifi"`) && html.includes('id="painel-wifi"'));
    assert.ok(!html.includes("Visitantes") && !html.includes("SenhaFicticia") && !html.includes(locA) && !html.includes(orgA), "sem rede, senha nem IDs no HTML");
    const tag = html.match(/data-wifi-versao="([0-9a-f]{16})"/)[1];
    const delivered = await wifiPost(code, { versao: tag });
    assert.equal(delivered.status, 200);
    assert.equal(delivered.headers.get("cache-control"), "no-store");
    const body = await delivered.json();
    assert.deepEqual({ rede: body.rede, senha: body.senha, perfil: body.perfil }, { rede: ssid, senha: passA, perfil: "Com senha" });
    assert.deepEqual(body.qr, wifiQrMatrix({ security: "WPA", ssid, password: passA }));
    assert.equal((await wifiPost(code, { versao: tag }, { origin: "https://evil.example" })).status, 403, "outra origem");
    assert.equal((await wifiPost(code, { versao: tag, rede: "x" })).status, 400, "campos extras");
    console.log("PASS 08F.3 publico: Wi-Fi na barra da placa da unidade, nada da rede no HTML, endpoint entrega rede/senha/QR da versao vigente, outra origem recusada");

    // ===== Rascunho novo nao muda o publico; nova publicacao invalida o painel antigo (409) =====
    const again = await client.request(path);
    await post(client, path, formFields(again.html, 'name="base_revision"'), { ...values, base_revision: "1", password: passA2 });
    assert.equal((await (await wifiPost(code, { versao: tag })).json()).senha, passA, "rascunho nao altera o publico");
    const review2 = plain((await client.request(path)).html);
    await post(client, path, formFields(review2, 'name="base_publication_revision"'), { confirmation: "confirm" });
    assert.equal((await wifiPost(code, { versao: tag })).status, 409, "painel antigo recebe 409");
    const tag2 = (await (await fetch(`${origin}/p/${code}`)).text()).match(/data-wifi-versao="([0-9a-f]{16})"/)[1];
    assert.equal((await (await wifiPost(code, { versao: tag2 })).json()).senha, passA2, "nova versao publicada");
    // Rede aberta: sem senha.
    const toOpen = await client.request(path);
    await post(client, path, formFields(toOpen.html, 'name="base_revision"'), { ...values, base_revision: "2", security: "OPEN", password: "" });
    await post(client, path, formFields(plain((await client.request(path)).html), 'name="base_publication_revision"'), { confirmation: "confirm" });
    const tag3 = (await (await fetch(`${origin}/p/${code}`)).text()).match(/data-wifi-versao="([0-9a-f]{16})"/)[1];
    const openBody = await (await wifiPost(code, { versao: tag3 })).json();
    assert.deepEqual({ senha: openBody.senha, perfil: openBody.perfil }, { senha: null, perfil: "Aberta" });
    // Desativar e publicar: o Wi-Fi sai do publico e o endpoint responde 404 neutro.
    const off = await client.request(path);
    await post(client, path, formFields(off.html, 'name="base_revision"'), { ...values, base_revision: "3", security: "OPEN", password: "", enabled: "" });
    const unpublished = await post(client, path, formFields(plain((await client.request(path)).html), 'name="base_publication_revision"'), { confirmation: "confirm" });
    assert.equal(new URL(unpublished.response.headers.get("location"), origin).search, "?status=unpublished");
    const offHtml = await (await fetch(`${origin}/p/${code}`)).text();
    assert.ok(!offHtml.includes("data-wifi") && !offHtml.includes('class="dock'), "sem Wi-Fi: sem barra");
    assert.equal((await wifiPost(code, { versao: tag3 })).status, 404);
    console.log("PASS 08F.3 ciclo: rascunho nao altera o publico, nova publicacao invalida o painel antigo (409), rede aberta sem senha, desativacao remove o Wi-Fi (404)");
  } finally {
    const menus = menuIds.map(id => `'${id}'`).join(",") || "null";
    const plates = plateCodes.map(c => `'${c}'`).join(",") || "null";
    const locs = locations.map(id => `'${id}'`).join(",") || "null";
    sql(`begin;
      alter table public.nfc_plate_status_transitions disable trigger nfc_plate_status_transitions_immutable;
      delete from public.nfc_plate_status_transitions where plate_id in (select id from public.nfc_plates where public_code in (${plates}));
      alter table public.nfc_plate_status_transitions enable trigger nfc_plate_status_transitions_immutable;
      alter table public.nfc_plate_configurations disable trigger nfc_plate_configurations_immutable;
      update public.nfc_plates set current_configuration_id = null, configuration_revision = 0 where public_code in (${plates});
      delete from public.nfc_plate_configurations where plate_id in (select id from public.nfc_plates where public_code in (${plates}));
      alter table public.nfc_plate_configurations enable trigger nfc_plate_configurations_immutable;
      delete from public.nfc_plates where public_code in (${plates});
      alter table public.nfc_location_wifi_versions disable trigger nfc_location_wifi_versions_immutable;
      alter table public.nfc_location_wifi_drafts disable trigger nfc_location_wifi_drafts_guard;
      delete from public.nfc_location_wifi_versions where location_id in (${locs});
      delete from public.nfc_location_wifi_drafts where location_id in (${locs});
      alter table public.nfc_location_wifi_drafts enable trigger nfc_location_wifi_drafts_guard;
      alter table public.nfc_location_wifi_versions enable trigger nfc_location_wifi_versions_immutable;
      delete from public.locations where id in (${locs});
      alter table public.nfc_menus disable trigger nfc_menus_guard;
      alter table public.nfc_menu_publications disable trigger nfc_menu_publications_immutable;
      alter table public.nfc_menu_publication_buttons disable trigger nfc_menu_publication_buttons_immutable;
      update public.nfc_menus set current_publication_id = null, publication_revision = 0, profile_asset_id = null, profile_focus_x = null,
        profile_focus_y = null, profile_zoom = null where id in (${menus});
      delete from public.nfc_menu_publication_buttons where publication_id in (select id from public.nfc_menu_publications where menu_id in (${menus}));
      delete from public.nfc_menu_publications where menu_id in (${menus});
      delete from public.nfc_menu_draft_buttons where menu_id in (${menus});
      delete from public.nfc_menus where id in (${menus});
      alter table public.nfc_menu_publication_buttons enable trigger nfc_menu_publication_buttons_immutable;
      alter table public.nfc_menu_publications enable trigger nfc_menu_publications_immutable;
      alter table public.nfc_menus enable trigger nfc_menus_guard;
      commit;`);
    assert.equal(sql(`select (select count(*) from public.nfc_menus where id in (${menus})) + (select count(*) from public.nfc_plates where public_code in (${plates}))
      + (select count(*) from public.locations where id in (${locs}));`).trim(), "0");
    console.log("Fixtures do 08F.3 (Wi-Fi) removidas do banco local.");
  }
}
