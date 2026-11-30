// Somente fixtures do harness local (08F.2). Pix por unidade pelo servidor real (next start): Dashboard (lista, rascunho
// cifrado, recusa de chave invalida, previa, publicacao com confirmacao), isolamento entre empresas, pagina publica da
// placa (somente a versao vigente), endpoint POST do QR (mesma origem, versao, 409 apos nova publicacao) e desativacao.
// Dados FICTICIOS: chaves em dominio reservado .invalid.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ensureMenuPhoto } from "./test-identity-fixture.mjs";
import { configurePlateMenu, newPlateMenuIdempotencyKey } from "../src/lib/nfc/plate-menu-configuration.ts";
import { activatePlate, newActivationKey } from "../src/lib/nfc/plate-lifecycle.ts";
import { serializePixBrCode } from "../src/lib/nfc/pix.ts";

const origin = "http://127.0.0.1:3106";
const keyA = "loja-a@exemplo.invalid";
const keyA2 = "loja-a-nova@exemplo.invalid";

export async function testNfcPixUi({ users, orgA, orgB, sql, login, formFields, choose }) {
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
  const pixPost = (code, body, headers = {}) => fetch(`${origin}/p/${code}/pix`, { method: "POST", body: JSON.stringify(body),
    headers: { origin, "content-type": "application/json", ...headers } });
  try {
    const locA = sql(`insert into public.locations(organization_id, name) values ('${orgA}','Unidade Pix A') returning id;`).trim().split("\n")[0];
    const locB = sql(`insert into public.locations(organization_id, name) values ('${orgB}','Unidade Pix B') returning id;`).trim().split("\n")[0];
    locations.push(locA, locB);
    const client = await login(users.a);
    await choose(client, orgA);

    // ===== Lista por unidade e isolamento =====
    const list = plain((await client.request("/app/nfc/pix")).html);
    assert.ok(list.includes("Unidade Pix A") && !list.includes("Unidade Pix B") && list.includes("Não configurado"), "lista so da empresa atual");
    assert.ok(plain((await client.request(`/app/nfc/pix/${locB}`)).html).includes("Unidade indisponível nesta empresa."), "unidade de outra empresa");
    const path = `/app/nfc/pix/${locA}`;
    const page = await client.request(path);
    assert.equal(page.response.status, 200);
    const fields = formFields(page.html, 'name="base_revision"');

    // ===== Rascunho: chave invalida recusada; valida cifrada =====
    const values = { location_id: locA, base_revision: "0", key_type: "CPF", key: "111.111.111-11", merchant_name: "Loja A", merchant_city: "SAO PAULO", enabled: "on" };
    const refused = await post(client, path, fields, values);
    assert.equal(refused.response.status, 200);
    assert.ok(plain(refused.html).includes("Chave inválida para o tipo escolhido."), "CPF invalido recusado");
    assert.equal(sql(`select count(*) from public.nfc_location_pix_drafts where location_id='${locA}';`).trim(), "0");
    const saved = await post(client, path, fields, { ...values, key_type: "EMAIL", key: keyA, merchant_name: "Loja Á Ficticia" });
    assert.ok(plain(saved.html).includes("Rascunho salvo."));
    assert.equal(sql(`select draft_revision||':'||key_type||':'||(envelope::text like '%loja-a%') from public.nfc_location_pix_drafts where location_id='${locA}';`).trim(),
      "1:EMAIL:false", "rascunho revisao 1, dados cifrados (chave ausente em claro)");
    console.log("PASS 08F.2 Dashboard: lista por unidade da empresa atual, unidade alheia indisponivel, chave invalida recusada, rascunho cifrado");

    // ===== Previa autenticada e publicacao confirmada =====
    const reviewed = plain((await client.request(path)).html);
    const expected = serializePixBrCode({ keyType: "EMAIL", key: keyA, merchantName: "Loja A Ficticia", merchantCity: "SAO PAULO" }, null);
    assert.ok(reviewed.includes('data-testid="pix-preview-payload"') && reviewed.includes(`>${expected}</textarea>`),
      "previa com o BR Code do rascunho (acento removido)");
    assert.ok(reviewed.includes("Nunca publicado") && reviewed.includes('data-testid="pix-publish"'));
    const publishFields = formFields(reviewed, 'name="base_publication_revision"');
    publishFields.delete("confirmation"); // formFields le o checkbox como marcado; aqui o envio e SEM confirmacao
    const noConfirm = await post(client, path, publishFields);
    assert.equal(new URL(noConfirm.response.headers.get("location"), origin).search, "?status=confirmation-required");
    const published = await post(client, path, publishFields, { confirmation: "confirm" });
    assert.equal(new URL(published.response.headers.get("location"), origin).search, "?status=published");
    assert.equal(sql(`select version_number||':'||enabled from public.nfc_location_pix_versions where location_id='${locA}';`).trim(), "1:true");
    // Empresa B: nao le nem publica.
    const b = users.b.client;
    assert.equal((await b.from("nfc_location_pix_drafts").select("location_id")).data.length, 0, "B nao le rascunhos de A");
    assert.equal((await b.from("nfc_location_pix_versions").select("id")).data.length, 0, "B nao le versoes de A");
    assert.equal((await b.rpc("nfc_publish_location_pix", { location_id: locA, base_draft_revision: 1, base_publication_revision: 1,
      idempotency_key: "pix-b-tentativa" })).error?.code, "42501", "B nao publica para A");
    console.log("PASS 08F.2 publicacao: previa autenticada com o BR Code, confirmacao exigida, versao 1; empresa B sem leitura nem escrita");

    // ===== Placa da unidade: pagina publica e endpoint =====
    const list2 = await client.request("/app/nfc/menus");
    const created = await post(client, "/app/nfc/menus", formFields(list2.html, 'name="idempotency_key"'));
    const menuId = new URL(created.response.headers.get("location"), origin).pathname.split("/").pop();
    menuIds.push(menuId);
    ensureMenuPhoto(sql, menuId);
    const menuPath = `/app/nfc/menus/${menuId}`;
    await post(client, menuPath, formFields((await client.request(menuPath)).html, 'name="content"'), { base_revision: "1",
      content: JSON.stringify({ displayName: "Café Pix", description: "", theme: "LIGHT", buttons: [{ type: "WEBSITE", title: "Site", destinationUrl: "https://site.example.com/", visible: true }] }) });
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
    assert.ok(html.includes(`data-pix="/p/${code}/pix"`) && html.includes(`data-copiar="${keyA}"`) && html.includes("Loja A Ficticia"));
    assert.ok(!html.includes(locA) && !html.includes(orgA) && !html.includes("000201"), "sem IDs internos nem payload no HTML");
    const tag = html.match(/data-pix-versao="([0-9a-f]{16})"/)[1];
    const charge = await pixPost(code, { valor: "10", versao: tag });
    assert.equal(charge.status, 200);
    assert.equal(charge.headers.get("cache-control"), "no-store");
    const chargeBody = await charge.json();
    assert.equal(chargeBody.payload, serializePixBrCode({ keyType: "EMAIL", key: keyA, merchantName: "Loja A Ficticia", merchantCity: "SAO PAULO" }, 1000));
    assert.equal((await pixPost(code, { valor: "", versao: tag }, { origin: "https://evil.example" })).status, 403, "outra origem");
    assert.equal((await pixPost(code, { valor: "1,234", versao: tag })).status, 422);
    console.log("PASS 08F.2 publico: Pix na barra da placa da unidade, CSP com connect-src 'self', endpoint gera o BR Code da versao vigente, outra origem recusada");

    // ===== Rascunho novo nao muda o publico; nova publicacao invalida o painel antigo (409) =====
    const again = await client.request(path);
    await post(client, path, formFields(again.html, 'name="base_revision"'), { ...values, base_revision: "1", key_type: "EMAIL", key: keyA2, merchant_name: "Loja A Ficticia" });
    assert.ok((await (await fetch(`${origin}/p/${code}`)).text()).includes(`data-copiar="${keyA}"`), "rascunho nao altera o publico");
    assert.equal((await pixPost(code, { valor: "", versao: tag })).status, 200);
    const review2 = plain((await client.request(path)).html);
    await post(client, path, formFields(review2, 'name="base_publication_revision"'), { confirmation: "confirm" });
    assert.equal((await pixPost(code, { valor: "", versao: tag })).status, 409, "painel antigo recebe 409");
    assert.ok((await (await fetch(`${origin}/p/${code}`)).text()).includes(`data-copiar="${keyA2}"`), "nova versao publicada");
    // Desativar e publicar: o Pix sai do publico e o endpoint responde 404 neutro.
    const off = await client.request(path);
    await post(client, path, formFields(off.html, 'name="base_revision"'), { ...values, base_revision: "2", key_type: "EMAIL", key: keyA2, merchant_name: "Loja A Ficticia", enabled: "" });
    const review3 = plain((await client.request(path)).html);
    const unpublished = await post(client, path, formFields(review3, 'name="base_publication_revision"'), { confirmation: "confirm" });
    assert.equal(new URL(unpublished.response.headers.get("location"), origin).search, "?status=unpublished");
    const offHtml = await (await fetch(`${origin}/p/${code}`)).text();
    assert.ok(!offHtml.includes("data-pix") && !offHtml.includes('class="dock') && !/<script/.test(offHtml.replace(/<script src="\/menu\/extras\.[0-9a-f]{12}\.js" integrity="sha384-[A-Za-z0-9+\/=]+" nonce="[A-Za-z0-9+\/=]+" defer><\/script>/g, "")), "sem Pix: sem barra; so o script proprio");
    const newTag = html.match(/data-pix-versao="([0-9a-f]{16})"/)[1];
    assert.equal((await pixPost(code, { valor: "", versao: newTag })).status, 404);
    console.log("PASS 08F.2 ciclo: rascunho nao altera o publico, nova publicacao invalida o painel antigo (409), desativacao publicada remove o Pix (404)");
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
      alter table public.nfc_location_pix_versions disable trigger nfc_location_pix_versions_immutable;
      alter table public.nfc_location_pix_drafts disable trigger nfc_location_pix_drafts_guard;
      delete from public.nfc_location_pix_versions where location_id in (${locs});
      delete from public.nfc_location_pix_drafts where location_id in (${locs});
      alter table public.nfc_location_pix_drafts enable trigger nfc_location_pix_drafts_guard;
      alter table public.nfc_location_pix_versions enable trigger nfc_location_pix_versions_immutable;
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
    console.log("Fixtures do 08F.2 (Pix) removidas do banco local.");
  }
}
