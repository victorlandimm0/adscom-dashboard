// Somente fixtures do harness local (08B). Telas afetadas por placas em modo MENU (compatibilidade de leitura, N6)
// e resolver publico no pior caso FORCADO (placa ACTIVE em MENU, impossivel pelos fluxos normais).
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createMenu, newMenuIdempotencyKey, publishMenu, saveMenuDraft } from "../src/lib/nfc/menus.ts";
import { configurePlateMenu, newPlateMenuIdempotencyKey } from "../src/lib/nfc/plate-menu-configuration.ts";

export async function testNfcPlateMenuUi({ users, orgA, sql, login, choose }) {
  const admin = users.admin.client;
  const menuName = "Menu UI 08B";
  const created = await createMenu(admin, { organizationId: orgA, idempotencyKey: newMenuIdempotencyKey("create") });
  assert.equal(created.status, "CONFIRMED");
  const menuId = created.menu.id;
  const plateCodes = [];
  try {
    const saved = await saveMenuDraft(admin, { menuId, baseRevision: 1, content: { displayName: menuName, description: null, theme: "LIGHT",
      buttons: [{ position: 1, type: "WEBSITE", title: "Site", destinationUrl: "https://ui-menu.example.com/", visible: true }] } });
    assert.equal(saved.status, "CONFIRMED");
    assert.equal((await publishMenu(admin, { menuId, baseDraftRevision: 2, basePublicationRevision: 0, baseScopeRevision: 0,
      idempotencyKey: newMenuIdempotencyKey("publish") })).status, "CONFIRMED");
    const insertPlate = (status) => {
      const code = randomBytes(16).toString("base64url");
      plateCodes.push(code);
      return sql(`insert into public.nfc_plates(organization_id,public_code,status,created_by)
        values ('${orgA}','${code}','${status}','${users.admin.id}') returning id;`).trim().split("\n")[0];
    };
    const prepared = insertPlate("PREPARED");
    const inactive = insertPlate("INACTIVE");
    for (const plateId of [prepared, inactive]) {
      const result = await configurePlateMenu(admin, { plateId, baseRevision: 0, menuId, idempotencyKey: newPlateMenuIdempotencyKey() });
      assert.equal(result.status, "CONFIRMED", JSON.stringify(result));
    }

    // ADMIN: empresa mostra o menu e NAO oferece ativacao/reativacao (N1).
    const adminBrowser = await login(users.admin);
    // O React separa nos de texto adjacentes com <!-- --> no HTML do servidor.
    const company = (await adminBrowser.request(`/admin/empresas/${orgA}`)).html.replaceAll("<!-- -->", "");
    assert.ok(company.includes(`Menu Digital — ${menuName}`), "Admin ve o menu vigente da placa");
    assert.equal((company.match(/data-testid="activation-menu-note"/g) ?? []).length, 2, "Ativar e Reativar indisponiveis em MENU");
    assert.ok(company.includes("Ativar indisponível: placas em modo Menu Digital") && company.includes("Reativar indisponível: placas em modo Menu Digital"));
    assert.ok(!company.includes("Destino vigente — indisponível"), "MENU nao aparece como destino indisponivel");

    // CLIENTE A: lista e detalhe em leitura, sem ativacao nem edicao de MENU.
    const client = await login(users.a);
    await choose(client, orgA);
    const list = (await client.request("/app/nfc")).html;
    assert.ok(list.includes(`Menu Digital — ${menuName}`), "Cliente ve o menu da placa");
    assert.equal((list.match(/data-testid="plate-menu-note"/g) ?? []).length, 2);
    assert.ok(!list.includes("Destino indisponível no momento"));
    const detail = await client.request(`/app/nfc/${prepared}`);
    assert.equal(detail.response.status, 200);
    assert.match(detail.html, /data-testid="current-mode"[^>]*>Menu Digital</);
    assert.match(detail.html, new RegExp(`data-testid="current-destination"[^>]*>${menuName}<`));
    assert.ok(detail.html.includes("Configuração publicada") && detail.html.includes('data-testid="current-menu-note"'));
    assert.ok(detail.html.includes('data-testid="configuration-unavailable"'), "CLIENTE nao edita placa nao ativa");
    // ADMIN no detalhe: le o modo MENU e pode publicar DIRECT (desassociar, N4).
    await choose(adminBrowser, orgA);
    const adminDetail = (await adminBrowser.request(`/app/nfc/${prepared}`)).html;
    assert.match(adminDetail, /data-testid="current-mode"[^>]*>Menu Digital</);
    assert.ok(adminDetail.includes('id="destination_url"'), "Admin pode publicar destino direto");
    console.log("PASS telas 08B: admin, lista e detalhe exibem MENU em leitura; ativacao/reativacao indisponiveis; DIRECT disponivel ao admin");

    // Pior caso FORCADO pelo proprietario (barreira N1 desligada so nesta transacao): resolver segue neutro.
    sql(`begin; alter table public.nfc_plates disable trigger nfc_plates_menu_not_public;
      update public.nfc_plates set status = 'ACTIVE' where id = '${prepared}';
      alter table public.nfc_plates enable trigger nfc_plates_menu_not_public; commit;`);
    const publicPage = await fetch(`http://127.0.0.1:3106/p/${plateCodes[0]}`, { redirect: "manual" });
    assert.equal(publicPage.status, 404, "MENU nunca e servido publicamente no 08B");
    assert.equal(publicPage.headers.get("location"), null);
    assert.ok(!(await publicPage.text()).includes(menuName), "Pagina neutra sem dados do menu");
    sql(`update public.nfc_plates set status = 'PREPARED' where id = '${prepared}';`);
    console.log("PASS resolver 08B: placa ACTIVE em MENU (forcada) responde 404 neutro, sem redirecionamento nem dados do menu");
  } finally {
    const plates = plateCodes.map(code => `'${code}'`).join(",") || "''";
    sql(`begin;
      alter table public.nfc_plate_configurations disable trigger nfc_plate_configurations_immutable;
      update public.nfc_plates set current_configuration_id = null, configuration_revision = 0 where public_code in (${plates});
      delete from public.nfc_plate_configurations where plate_id in (select id from public.nfc_plates where public_code in (${plates}));
      alter table public.nfc_plate_configurations enable trigger nfc_plate_configurations_immutable;
      delete from public.nfc_plates where public_code in (${plates});
      alter table public.nfc_menus disable trigger nfc_menus_guard;
      alter table public.nfc_menu_publications disable trigger nfc_menu_publications_immutable;
      alter table public.nfc_menu_publication_buttons disable trigger nfc_menu_publication_buttons_immutable;
      update public.nfc_menus set current_publication_id = null, publication_revision = 0 where id = '${menuId}';
      delete from public.nfc_menu_publication_buttons where publication_id in (select id from public.nfc_menu_publications where menu_id = '${menuId}');
      delete from public.nfc_menu_publications where menu_id = '${menuId}';
      delete from public.nfc_menu_draft_buttons where menu_id = '${menuId}';
      delete from public.nfc_menus where id = '${menuId}';
      alter table public.nfc_menu_publication_buttons enable trigger nfc_menu_publication_buttons_immutable;
      alter table public.nfc_menu_publications enable trigger nfc_menu_publications_immutable;
      alter table public.nfc_menus enable trigger nfc_menus_guard;
      commit;`);
    assert.equal(sql(`select (select count(*) from public.nfc_plates where public_code in (${plates})) + (select count(*) from public.nfc_menus where id = '${menuId}');`).trim(), "0");
    console.log("Fixtures de placas em MENU (UI) removidas do banco local.");
  }
}
