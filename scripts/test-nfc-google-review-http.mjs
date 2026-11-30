// Somente fixtures do harness local (08F.1). Botao "Avaliar no Google" pelo servidor real (next start):
// editor (cartao proprio, link oficial, sempre primeiro, titulo ignorado), recusa de link fora dos formatos aprovados,
// previa autenticada, revisao da publicacao, publicacao e pagina publica (bloco em destaque no topo).
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { menuExtrasScript } from "../src/lib/nfc/public-extras/manifest.ts";
import { ensureMenuPhoto } from "./test-identity-fixture.mjs";
import { configurePlateMenu, newPlateMenuIdempotencyKey } from "../src/lib/nfc/plate-menu-configuration.ts";
import { activatePlate, newActivationKey } from "../src/lib/nfc/plate-lifecycle.ts";

const origin = "http://127.0.0.1:3106";
const reviewUrl = "https://g.page/r/CQ6Nn3-3uKAmEBM/review";

export async function testNfcGoogleReviewUi({ users, orgA, sql, login, formFields, choose }) {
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
  const content = (buttons) => JSON.stringify({ displayName: "Café Google", description: "", theme: "LIGHT", buttons });
  const draftButtons = (menuId) => sql(`select string_agg(position||':'||button_type||':'||coalesce(title,'null')||':'||coalesce(destination_url,'null')||':'||visible, ',' order by position)
    from public.nfc_menu_draft_buttons where menu_id='${menuId}';`).trim();
  try {
    const client = await login(users.a);
    await choose(client, orgA);
    const list = await client.request("/app/nfc/menus");
    const created = await post(client, "/app/nfc/menus", formFields(list.html, 'name="idempotency_key"'));
    assert.equal(created.response.status, 303);
    const menuId = new URL(created.response.headers.get("location"), origin).pathname.split("/").pop();
    menuIds.push(menuId);
    ensureMenuPhoto(sql, menuId);
    const path = `/app/nfc/menus/${menuId}`;
    const publishFromReview = async () => {
      const review = await client.request(`${path}/publicar`);
      assert.equal(review.response.status, 200);
      const published = await post(client, `${path}/publicar`, formFields(review.html, 'name="base_scope_revision"'), { confirmation: "confirm" });
      assert.equal(published.response.status, 303);
      assert.equal(new URL(published.response.headers.get("location"), origin).search, "?status=published");
    };

    // ===== Editor: cartao proprio, sem Google no seletor de tipo dos botoes comuns =====
    const editor = await client.request(path);
    assert.equal(editor.response.status, 200);
    assert.ok(editor.html.includes('data-testid="google-review-empty"') && editor.html.includes('data-testid="add-google-review"'), "oferta de adicionar o Google");
    assert.ok(!editor.html.includes('<option value="GOOGLE_REVIEW"'), "Google fora do seletor de tipo");
    const fields = formFields(editor.html, 'name="content"');

    // Link fora dos formatos oficiais: recusado, nada salvo.
    const refused = await post(client, path, fields, { base_revision: "1", content: content([
      { type: "GOOGLE_REVIEW", title: "", destinationUrl: "https://www.google.com/maps/place/Cafe", visible: true },
      { type: "WEBSITE", title: "Site", destinationUrl: "https://site.example.com/", visible: true }]) });
    assert.ok([200, 303].includes(refused.response.status));
    assert.equal(sql(`select draft_revision from public.nfc_menus where id='${menuId}';`).trim(), "1", "link do Maps recusado sem gravar");

    // Google enviado depois de um botao comum e com titulo: gravado na posicao 1, sem titulo.
    const saved = await post(client, path, fields, { base_revision: "1", content: content([
      { type: "WEBSITE", title: "Site", destinationUrl: "https://site.example.com/", visible: true },
      { type: "GOOGLE_REVIEW", title: "ignorado", destinationUrl: reviewUrl, visible: true }]) });
    assert.ok([200, 303].includes(saved.response.status));
    assert.equal(draftButtons(menuId), `1:GOOGLE_REVIEW:null:${reviewUrl}:true,2:WEBSITE:Site:https://site.example.com/:true`, "Google primeiro e sem titulo");
    const afterSave = plain((await client.request(path)).html);
    assert.ok(afterSave.includes('data-testid="google-review-row"') && afterSave.includes(`value="${reviewUrl}"`) && afterSave.includes("Botão nº 1 — Avaliar no Google"),
      "cartao do Google com o link salvo");
    assert.ok(afterSave.includes("2 de 10 botões (inclui ocultos)"), "Google conta nas 10 vagas");
    console.log("PASS 08F.1 editor: cartao proprio, Google fora do seletor, link do Maps recusado, Google salvo na posicao 1 sem titulo, conta nas vagas");

    // ===== Previa autenticada e revisao =====
    const cookie = [...client.jar].map(([n, v]) => `${n}=${v}`).join("; ");
    const preview = await fetch(`${origin}${path}/previa`, { headers: { Cookie: cookie } });
    const previewHtml = await preview.text();
    assert.equal(preview.status, 200);
    assert.ok(previewHtml.includes(`<ul class="links"><li class="heroi g"><a class="tile" data-tipo="GOOGLE_REVIEW" href="${reviewUrl}"`) && previewHtml.includes('<span class="label">Avaliar no Google<span class="stars">'),
      "previa com o bloco do Google no topo");
    const review = plain((await client.request(`${path}/publicar`)).html);
    assert.match(review, /data-testid="review-buttons"[\s\S]*?<li class="break-words">Avaliar no Google<\/li><li class="break-words">Site<\/li>/, "revisao com o rotulo padronizado");

    // ===== Publicacao pela confirmacao HTTP real da tela e pagina publica =====
    const r = sql(`select draft_revision||'|'||publication_revision||'|'||scope_revision from public.nfc_menus where id='${menuId}';`).trim().split("|").map(Number);
    await publishFromReview();
    const code = randomBytes(16).toString("base64url");
    const plateId = sql(`insert into public.nfc_plates(organization_id, public_code, status, created_by) values ('${orgA}','${code}','PREPARED','${users.admin.id}') returning id;`).trim().split("\n")[0];
    plateCodes.push(code);
    assert.equal((await configurePlateMenu(admin, { plateId, baseRevision: 0, menuId, idempotencyKey: newPlateMenuIdempotencyKey() })).status, "CONFIRMED");
    assert.equal((await activatePlate(admin, { plateId, expectedStatus: "PREPARED", baseConfigurationRevision: 1, idempotencyKey: newActivationKey() })).status, "CONFIRMED");
    const page = await fetch(`${origin}/p/${code}`);
    const html = await page.text();
    assert.equal(page.status, 200);
    assert.ok(html.includes(`<ul class="links"><li class="heroi g"><a class="tile" data-tipo="GOOGLE_REVIEW" href="${reviewUrl}" rel="noopener noreferrer nofollow" referrerpolicy="no-referrer">`),
      "pagina publica: Google no topo, em destaque");
    assert.equal((html.match(/class="heroi g"/g) ?? []).length, 1);
    assert.ok(!/<script/i.test(html.replace(/<script src="\/menu\/extras\.[0-9a-f]{12}\.js" integrity="sha384-[A-Za-z0-9+\/=]+" nonce="[A-Za-z0-9+\/=]+" defer><\/script>/g, "")) && (html.match(/<script/g) ?? []).length === 1 && !html.includes(menuId), "somente o script proprio e sem IDs");
    // Sem Pix/Wi-Fi publicados: sem barra, paineis nem connect-src; o script proprio so traz o retorno ao toque.
    assert.ok(!html.includes('class="dock') && !html.includes("<dialog") && !page.headers.get("content-security-policy").includes("connect-src"));
    // O script versionado e servido pela propria origem, imutavel, com os bytes que a integridade (SRI) declara.
    const script = await fetch(`${origin}${menuExtrasScript.file}`);
    assert.equal(script.status, 200);
    assert.equal(script.headers.get("cache-control"), "public, max-age=31536000, immutable");
    assert.match(script.headers.get("content-type"), /javascript/);
    assert.equal(`sha384-${createHash("sha384").update(Buffer.from(await script.arrayBuffer())).digest("base64")}`, menuExtrasScript.integrity);

    // Rascunho com o Google oculto NAO muda o publico ate publicar.
    const hidden = await post(client, path, formFields((await client.request(path)).html, 'name="content"'), { base_revision: String(r[0]), content: content([
      { type: "GOOGLE_REVIEW", title: "", destinationUrl: reviewUrl, visible: false },
      { type: "WEBSITE", title: "Site", destinationUrl: "https://site.example.com/", visible: true }]) });
    assert.ok([200, 303].includes(hidden.response.status));
    assert.ok(draftButtons(menuId).startsWith(`1:GOOGLE_REVIEW:null:${reviewUrl}:false`), "Google oculto no rascunho");
    assert.ok((await (await fetch(`${origin}/p/${code}`)).text()).includes('class="heroi g"'), "publico inalterado antes de publicar");
    console.log("PASS 08F.1 publicacao: previa e revisao com o rotulo padronizado; pagina publica com o Google em destaque no topo; rascunho oculto nao altera o publico");
    await publishFromReview();
    const hiddenPage = await fetch(`${origin}/p/${code}`);
    const hiddenHtml = await hiddenPage.text();
    assert.equal(hiddenPage.status, 200);
    assert.ok(!hiddenHtml.includes(reviewUrl) && !hiddenHtml.includes("Avaliar no Google") && hiddenHtml.includes("https://site.example.com/"), "publicacao oculta nao expoe o Google");
    const editorHidden = await client.request(path);
    assert.ok(plain(editorHidden.html).includes("2 de 10 botões (inclui ocultos)"), "ocultar nao libera vaga");
    const shown = await post(client, path, formFields(editorHidden.html, 'name="content"'), { content: content([
      { type: "WEBSITE", title: "Site", destinationUrl: "https://site.example.com/", visible: true },
      { type: "GOOGLE_REVIEW", title: "", destinationUrl: reviewUrl, visible: true }]) });
    assert.ok([200, 303].includes(shown.response.status));
    assert.ok(draftButtons(menuId).startsWith(`1:GOOGLE_REVIEW:null:${reviewUrl}:true`), "reexibicao reorganiza para o topo");
    assert.ok(!(await (await fetch(`${origin}/p/${code}`)).text()).includes(reviewUrl), "reexibir rascunho nao muda publicacao oculta");
    await publishFromReview();
    const shownPage = await fetch(`${origin}/p/${code}`);
    const shownHtml = await shownPage.text();
    assert.equal(shownPage.status, 200);
    assert.ok(shownHtml.includes(`<ul class="links"><li class="heroi g"><a class="tile" data-tipo="GOOGLE_REVIEW" href="${reviewUrl}"`), "Google republicado no topo");
    assert.equal(sql(`select string_agg(p.revision||':'||b.visible, ',' order by p.revision) from public.nfc_menu_publications p join public.nfc_menu_publication_buttons b on b.publication_id=p.id where p.menu_id='${menuId}' and b.button_type='GOOGLE_REVIEW';`).trim(),
      "1:true,2:false,3:true", "tres snapshots preservados sem alterar o historico");
    console.log("PASS 08F.1 ciclo HTTP: publicar, ocultar e republicar, reexibir e republicar; pagina publica, contagem e snapshots imutaveis");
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
    console.log("Fixtures do 08F.1 (Google) removidas do banco local.");
  }
}
