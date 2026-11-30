// Somente fixtures do harness local. Direcao "Chegada" etapa 4 (solucao aprovada em 24/11/2026): cor do menu confirmada no
// editor, revisada, CONGELADA na publicacao e servida sem recalculo pela pagina publica.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { ensureMenuPhoto } from "./test-identity-fixture.mjs";
import { configurePlateMenu, newPlateMenuIdempotencyKey } from "../src/lib/nfc/plate-menu-configuration.ts";
import { activatePlate, newActivationKey } from "../src/lib/nfc/plate-lifecycle.ts";

const origin = "http://127.0.0.1:3106";

export async function testNfcMenuAccentUi({ users, orgA, sql, login, formFields, choose }) {
  const admin = users.admin.client;
  const menuIds = [];
  const plateCodes = [];
  const post = (browser, path, fields, values = {}) => {
    const form = new FormData();
    for (const [key, value] of fields) form.set(key, value);
    for (const [key, value] of Object.entries(values)) form.set(key, value);
    return browser.request(path, form);
  };
  const plain = (html) => html.replaceAll("<!-- -->", "");
  const content = (accent, theme = "LIGHT") => JSON.stringify({ displayName: "Café Cor", description: "", theme, accent,
    buttons: [{ type: "WEBSITE", title: "Site", destinationUrl: "https://cor.example.com/", visible: true }] });
  const trio = (id, table = "nfc_menus", column = "id") => sql(`select coalesce(accent_color,'-')||' '||coalesce(accent_on_color,'-')||' '||coalesce(accent_ink_color,'-')
    from public.${table} where ${column}='${id}' order by 1 limit 1;`).trim();
  const block = "<style>body.light{--accent:#D2232A;--on-accent:#FFFFFF;--accent-ink:#D2232A;--focus:#D2232A}</style>";
  try {
    const client = await login(users.a);
    await choose(client, orgA);
    const list = await client.request("/app/nfc/menus");
    const created = await post(client, "/app/nfc/menus", formFields(list.html, 'name="idempotency_key"'));
    const menuId = new URL(created.response.headers.get("location"), origin).pathname.split("/").pop();
    menuIds.push(menuId);
    ensureMenuPhoto(sql, menuId);
    const path = `/app/nfc/menus/${menuId}`;

    // ===== Editor: cartao da cor; cor invalida recusada; cor escolhida vira o trio do tema =====
    const editor = plain((await client.request(path)).html);
    assert.ok(editor.includes('data-testid="accent-picker"') && editor.includes("Padrão ADSCOM") && editor.includes("Outra cor"), "cartao Cor do menu");
    const fields = formFields(editor, 'name="content"');
    await post(client, path, fields, { base_revision: "1", content: content("vermelho") });
    assert.equal(trio(menuId), "- - -", "cor invalida nao gravada");
    assert.equal(sql(`select draft_revision from public.nfc_menus where id='${menuId}';`).trim(), "1");
    await post(client, path, fields, { base_revision: "1", content: content("#d2232a") });
    assert.equal(trio(menuId), "#D2232A #FFFFFF #D2232A", "trio calculado no servidor para o tema claro");
    const reopened = plain((await client.request(path)).html);
    assert.ok(reopened.includes("Botão principal") && reopened.includes('data-testid="accent-sample"'), "amostra da cor no editor");
    console.log("PASS etapa 4 editor: cartao da cor, cor invalida recusada, trio calculado no servidor e gravado no rascunho");

    // ===== Previa (rascunho) e revisao com a amostra =====
    const cookie = [...client.jar].map(([n, v]) => `${n}=${v}`).join("; ");
    const preview = await (await fetch(`${origin}${path}/previa`, { headers: { Cookie: cookie } })).text();
    assert.ok(preview.includes(block), "previa com a cor do rascunho");
    const review = plain((await client.request(`${path}/publicar`)).html);
    assert.match(review, /data-testid="review-accent"[\s\S]*?#D2232A/, "revisao mostra a cor a publicar");

    // ===== Publicacao congela; placa mostra exatamente o trio publicado =====
    const published = await post(client, `${path}/publicar`, formFields(review, 'name="base_scope_revision"'), { confirmation: "confirm" });
    assert.equal(new URL(published.response.headers.get("location"), origin).search, "?status=published");
    assert.equal(trio(menuId, "nfc_menu_publications", "menu_id"), "#D2232A #FFFFFF #D2232A", "publicacao congela o trio");
    const code = randomBytes(16).toString("base64url");
    const plateId = sql(`insert into public.nfc_plates(organization_id, public_code, status, created_by) values ('${orgA}','${code}','PREPARED','${users.admin.id}') returning id;`).trim().split("\n")[0];
    plateCodes.push(code);
    assert.equal((await configurePlateMenu(admin, { plateId, baseRevision: 0, menuId, idempotencyKey: newPlateMenuIdempotencyKey() })).status, "CONFIRMED");
    assert.equal((await activatePlate(admin, { plateId, expectedStatus: "PREPARED", baseConfigurationRevision: 1, idempotencyKey: newActivationKey() })).status, "CONFIRMED");
    assert.ok((await (await fetch(`${origin}/p/${code}`)).text()).includes(block), "pagina publica com o trio publicado");
    console.log("PASS etapa 4 publicacao: previa e revisao com a cor, publicacao congela o trio, pagina publica usa exatamente o trio publicado");

    // ===== Rascunho posterior nao muda o publico; padrao ADSCOM so depois de publicar =====
    const again = formFields(plain((await client.request(path)).html), 'name="content"');
    await post(client, path, again, { base_revision: "2", content: content("") });
    assert.equal(trio(menuId), "- - -", "rascunho de volta ao padrao ADSCOM");
    assert.ok((await (await fetch(`${origin}/p/${code}`)).text()).includes(block), "publico continua com a cor publicada");
    const review2 = plain((await client.request(`${path}/publicar`)).html);
    assert.match(review2, /data-testid="review-accent"[\s\S]*?Padrão ADSCOM/);
    await post(client, `${path}/publicar`, formFields(review2, 'name="base_scope_revision"'), { confirmation: "confirm" });
    assert.ok(!(await (await fetch(`${origin}/p/${code}`)).text()).includes("body.light{--accent:"), "padrao ADSCOM publicado: sem bloco de cor (Cobalt)");
    console.log("PASS etapa 4 ciclo: rascunho nao altera o publico; padrao ADSCOM so apos nova publicacao");
  } finally {
    const plates = plateCodes.map((code) => `'${code}'`).join(",") || "''";
    const menus = menuIds.map((id) => `'${id}'`).join(",") || "'00000000-0000-0000-0000-000000000000'";
    sql(`begin;
      alter table public.nfc_plate_status_transitions disable trigger nfc_plate_status_transitions_immutable;
      delete from public.nfc_plate_status_transitions where plate_id in (select id from public.nfc_plates where public_code in (${plates}));
      alter table public.nfc_plate_status_transitions enable trigger nfc_plate_status_transitions_immutable;
      alter table public.nfc_plate_configurations disable trigger nfc_plate_configurations_immutable;
      update public.nfc_plates set current_configuration_id = null, configuration_revision = 0 where public_code in (${plates});
      delete from public.nfc_plate_configurations where plate_id in (select id from public.nfc_plates where public_code in (${plates}));
      alter table public.nfc_plate_configurations enable trigger nfc_plate_configurations_immutable;
      delete from public.nfc_plates where public_code in (${plates});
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
    assert.equal(sql(`select (select count(*) from public.nfc_menus where id in (${menus})) + (select count(*) from public.nfc_plates where public_code in (${plates}));`).trim(), "0");
    console.log("Fixtures da cor do menu (etapa 4) removidas do banco local.");
  }
}
