// Somente fixtures do harness local (V12, incremento 2): página da placa com alternância "Menu Digital | Link direto".
// Fixtures identificáveis ("https://v12p-…", menus "V12P …"), limpeza em finally e conferência de que os dados
// fora das empresas de teste continuam idênticos. Valida: os dois formulários sempre no HTML, painel inicial pelo
// destino publicado (menu publicado ≠ menu associado), estado depois de erros, CLIENTE sem alternância em placa
// não ativa e bloco da equipe ADSCOM só para ADMIN.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createMenu, newMenuIdempotencyKey, publishMenu, saveMenuDraft } from "../src/lib/nfc/menus.ts";
import { configurePlateMenu, newPlateMenuIdempotencyKey } from "../src/lib/nfc/plate-menu-configuration.ts";
import { configurePlateDirect, newIdempotencyKey } from "../src/lib/nfc/plate-configuration.ts";
import { ensureMenuPhoto, locationIdentityBase } from "./test-identity-fixture.mjs";
import { reviewSearch } from "../src/lib/nfc/plate-configuration-flow.ts";

export async function testNfcPlatePageUi({ users, orgA, orgB, sql, login, formFields, choose }) {
  const admin = users.admin.client;
  const organizations = `'${orgA}','${orgB}'`;
  const menuIds = [];
  const plateIds = [];
  const outside = () => sql(`select
      (select count(*) from public.nfc_plates where organization_id not in (${organizations}))||'|'||
      (select count(*) from public.nfc_plate_configurations where organization_id not in (${organizations}))||'|'||
      (select count(*) from public.nfc_menus where organization_id not in (${organizations}));`).trim();
  const before = outside();
  const plain = (html) => html.replaceAll("<!-- -->", "").replaceAll("&quot;", '"');
  const success = (result) => { assert.equal(result.error?.code ?? null, null, JSON.stringify(result.error)); return result.data; };
  // Rádios da alternância: qual está marcado no HTML do servidor.
  const checkedMode = (html) => {
    const radios = [...html.matchAll(/<input[^>]*name="destination-mode"[^>]*>/g)].map(match => match[0]);
    assert.equal(radios.length, 2, "dois rádios de alternância");
    const checked = radios.filter(tag => /\schecked(=""|\s|\/|>)/.test(tag));
    assert.equal(checked.length, 1, "exatamente um painel inicial");
    return checked[0].match(/value="(menu|direct)"/)[1];
  };
  const bothPanels = (html, label) => {
    assert.ok(html.includes('data-testid="destination-panel-menu"') && html.includes('data-testid="menu-mode"'), `painel de menu no HTML (${label})`);
    assert.ok(html.includes('data-testid="destination-panel-direct"') && html.includes('id="destination_url"'), `painel de link direto no HTML (${label})`);
    assert.ok(html.includes("Como a placa abre</legend>"), `grupo de rádios com legenda (${label})`);
  };
  const insertPlate = (organizationId, status) => {
    const code = randomBytes(16).toString("base64url");
    const id = sql(`insert into public.nfc_plates(organization_id,public_code,status,created_by)
      values ('${organizationId}','${code}','${status}','${users.admin.id}') returning id;`).trim().split("\n")[0];
    plateIds.push(id);
    return { id, code, path: `/app/nfc/${id}` };
  };
  const newMenu = async (displayName, publish) => {
    const created = await createMenu(admin, { organizationId: orgA, idempotencyKey: newMenuIdempotencyKey("create") });
    assert.equal(created.status, "CONFIRMED");
    const menuId = created.menu.id;
    menuIds.push(menuId);
    const draft = success(await admin.from("nfc_menus").select("draft_revision").eq("id", menuId).single());
    assert.equal((await saveMenuDraft(admin, { menuId, baseRevision: draft.draft_revision, content: { displayName, description: null, theme: "LIGHT",
      buttons: [{ position: 1, type: "WEBSITE", title: "Site", destinationUrl: "https://v12p-menu.example.com/", visible: true }] } })).status, "CONFIRMED");
    if (publish) {
      const menu = success(await admin.from("nfc_menus").select("draft_revision, publication_revision, scope_revision").eq("id", menuId).single());
      assert.equal((await publishMenu(admin, { menuId, baseDraftRevision: menu.draft_revision, basePublicationRevision: menu.publication_revision,
        baseScopeRevision: menu.scope_revision, baseIdentityRevision: ensureMenuPhoto(sql, menuId), baseLocationIdentityRevision: locationIdentityBase(sql, menuId),
        idempotencyKey: newMenuIdempotencyKey("publish") })).status, "CONFIRMED");
    }
    return menuId;
  };

  try {
    assert.equal(sql(`select count(*) from public.nfc_menus where organization_id='${orgA}';`).trim(), "0", "Empresa A começa sem menus");
    const client = await login(users.a);
    await choose(client, orgA);
    const page = async (browser, path) => {
      const { response, html } = await browser.request(path);
      assert.equal(response.status, 200, path);
      return plain(html);
    };

    // ===== Sem destino: menu só em rascunho NÃO conta; com menu publicado, Menu Digital abre primeiro =====
    const empty = insertPlate(orgA, "ACTIVE");
    await newMenu("V12P Só Rascunho", false);
    let html = await page(client, empty.path);
    bothPanels(html, "sem destino");
    assert.equal(checkedMode(html), "direct", "sem menu publicado: Link direto");
    assert.ok(html.includes('data-testid="menu-options-empty"'));
    const published = await newMenu("V12P Menu Publicado", true);
    html = await page(client, empty.path);
    assert.equal(checkedMode(html), "menu", "sem destino e com menu publicado: Menu Digital");
    assert.ok(html.includes('data-testid="current-destination-empty"'));
    console.log("PASS página V12: sem destino → Link direto sem menu publicado; Menu Digital com menu publicado (rascunho não conta)");

    // ===== Destino efetivamente publicado define o painel, mesmo havendo menu publicado =====
    const direct = insertPlate(orgA, "ACTIVE");
    const directUrl = "https://v12p-direto.example.com/";
    assert.equal((await configurePlateDirect(users.a.client, { plateId: direct.id, baseRevision: 0, idempotencyKey: newIdempotencyKey(), destinationUrl: directUrl })).status, "CONFIRMED");
    html = await page(client, direct.path);
    bothPanels(html, "DIRECT");
    assert.equal(checkedMode(html), "direct", "DIRECT publicado: Link direto");
    assert.ok(html.includes(`data-testid="current-destination">${directUrl}<`) && html.includes(">Link direto<"));
    const menuPlate = insertPlate(orgA, "ACTIVE");
    assert.equal((await configurePlateMenu(admin, { plateId: menuPlate.id, baseRevision: 0, menuId: published, idempotencyKey: newPlateMenuIdempotencyKey() })).status, "CONFIRMED");
    html = await page(client, menuPlate.path);
    bothPanels(html, "MENU");
    assert.equal(checkedMode(html), "menu", "MENU publicado: Menu Digital");
    assert.ok(html.includes('data-testid="current-mode">Menu Digital<') && html.includes("Voltar para destino direto"));
    console.log("PASS página V12: painel inicial segue o destino publicado (DIRECT → Link direto, MENU → Menu Digital)");

    // ===== Estado depois de erros: o fluxo que falhou continua aberto, com o valor digitado =====
    const typed = "http://v12p-invalido.example.com";
    const invalid = await client.request(menuPlate.path, (() => {
      const form = new FormData();
      for (const [key, value] of formFields(html, 'id="destination_url"')) form.set(key, value);
      form.set("destination_url", typed);
      return form;
    })());
    assert.equal(invalid.response.status, 303);
    const invalidUrl = new URL(invalid.response.headers.get("location"), "http://127.0.0.1:3106");
    assert.equal(invalidUrl.searchParams.get("status"), "invalid-destination");
    html = await page(client, invalidUrl.pathname + invalidUrl.search);
    assert.equal(checkedMode(html), "direct", "erro no link direto mantém Link direto mesmo em placa MENU");
    assert.equal(formFields(html, 'id="destination_url"').get("destination_url"), typed, "valor recusado volta ao campo");
    assert.ok(/id="destination_url"[^>]*aria-invalid="true"|aria-invalid="true"[^>]*id="destination_url"/.test(html), "campo marcado como inválido");
    html = await page(client, `${direct.path}?status=menu-revision-conflict`);
    assert.equal(checkedMode(html), "menu", "erro de menu mantém Menu Digital mesmo em placa DIRECT");
    html = await page(client, direct.path + reviewSearch({ destinationUrl: "https://v12p-velho.example.com/", baseRevision: 0, idempotencyKey: newIdempotencyKey() }));
    assert.ok(html.includes('data-testid="stale-review"'));
    assert.equal(checkedMode(html), "direct", "revisão de link vencida reabre Link direto");
    console.log("PASS página V12: estado preservado depois de erros (link inválido, conflito de menu, revisão vencida)");

    // ===== Permissões: CLIENTE em placa não ativa sem alternância; bloco da equipe só para ADMIN =====
    const prepared = insertPlate(orgA, "PREPARED");
    html = await page(client, prepared.path);
    assert.ok(html.includes('data-testid="configuration-unavailable"'));
    assert.ok(!html.includes('name="destination-mode"') && !html.includes('id="destination_url"') && !html.includes('data-testid="menu-mode"'));
    for (const path of [prepared.path, direct.path]) {
      const clientHtml = await page(client, path);
      assert.ok(!clientHtml.includes('data-testid="admin-plate-note"') && !clientHtml.includes('href="/admin'), "CLIENTE não vê o bloco da equipe");
      assert.ok(!/[Bb]loque/.test(clientHtml), "CLIENTE não vê bloqueios");
    }
    const adminBrowser = await login(users.admin);
    await choose(adminBrowser, orgA);
    html = await page(adminBrowser, prepared.path);
    assert.ok(html.includes('data-testid="admin-plate-note"') && html.includes(`href="/admin/empresas/${orgA}"`), "ADMIN vê o bloco com link para a administração");
    bothPanels(html, "ADMIN em PREPARED");
    assert.ok(html.includes('data-testid="not-active-note"') && html.includes('data-testid="menu-admin-note"'));
    console.log("PASS página V12: CLIENTE sem alternância em placa não ativa; bloco da equipe ADSCOM só para ADMIN");
  } finally {
    const plates = plateIds.map(id => `'${id}'`).join(",") || "null";
    const menus = menuIds.map(id => `'${id}'`).join(",") || "null";
    sql(`begin;
      alter table public.nfc_plate_configurations disable trigger nfc_plate_configurations_immutable;
      update public.nfc_plates set current_configuration_id = null, configuration_revision = 0 where id in (${plates});
      delete from public.nfc_plate_configurations where plate_id in (${plates});
      alter table public.nfc_plate_configurations enable trigger nfc_plate_configurations_immutable;
      delete from public.nfc_plates where id in (${plates});
      alter table public.nfc_menus disable trigger nfc_menus_guard;
      alter table public.nfc_menu_publications disable trigger nfc_menu_publications_immutable;
      alter table public.nfc_menu_publication_buttons disable trigger nfc_menu_publication_buttons_immutable;
      update public.nfc_menus set current_publication_id = null, publication_revision = 0 where id in (${menus});
      delete from public.nfc_menu_publication_buttons where publication_id in (select id from public.nfc_menu_publications where menu_id in (${menus}));
      delete from public.nfc_menu_publications where menu_id in (${menus});
      delete from public.nfc_menu_draft_buttons where menu_id in (${menus});
      delete from public.nfc_menus where id in (${menus});
      alter table public.nfc_menu_publication_buttons enable trigger nfc_menu_publication_buttons_immutable;
      alter table public.nfc_menu_publications enable trigger nfc_menu_publications_immutable;
      alter table public.nfc_menus enable trigger nfc_menus_guard;
      commit;`);
    assert.equal(sql(`select (select count(*) from public.nfc_plates where id in (${plates})) + (select count(*) from public.nfc_menus where id in (${menus}));`).trim(), "0");
    assert.equal(outside(), before, "Dados fora das empresas de teste intactos");
    console.log("Fixtures da página da placa V12 removidas; dados preexistentes intactos.");
  }
}
