// Somente fixtures do harness local (08D.1). Editor do Menu Digital por HTML SSR e POSTs reais de Server Actions:
// criar, salvar (incompleto, invalido, conflito com texto preservado), autorizacao, CSRF, pre-visualizacao fiel e
// privada, revisao/publicacao com revisoes apresentadas (PT409 em mudancas) e pagina publica inalterada ate publicar.
import assert from "node:assert/strict";
import { ensureMenuPhoto } from "./test-identity-fixture.mjs";
import { randomBytes } from "node:crypto";
import { previewMenu, readDraftStatus, readMenuScope } from "../src/lib/nfc/menu-editor.ts";
import { readMenuIdentity } from "../src/lib/nfc/menu-identity-editor.ts";
import { newMenuIdempotencyKey, publishMenu } from "../src/lib/nfc/menus.ts";
import { renderMenuPage, unavailableBody } from "../src/lib/nfc/public-resolver-response.ts";
import { configurePlateMenu, newPlateMenuIdempotencyKey } from "../src/lib/nfc/plate-menu-configuration.ts";
import { activatePlate, newActivationKey } from "../src/lib/nfc/plate-lifecycle.ts";
import { blockDestination, blockPlate, newBlockKey, newDestinationBlockKey } from "../src/lib/nfc/plate-blocks.ts";

const origin = "http://127.0.0.1:3106";
const blockedUrl = "https://bloq-editor.example.com/";

export async function testNfcMenuEditorUi({ users, orgA, orgB, sql, session, login, formFields, choose }) {
  const admin = users.admin.client;
  const menuIds = [];
  const plateCodes = [];
  const post = (browser, path, fields, values = {}) => {
    const form = new FormData();
    for (const [key, value] of fields) form.set(key, value);
    for (const [key, value] of Object.entries(values)) form.set(key, value);
    return browser.request(path, form);
  };
  const row = (menuId) => sql(`select draft_revision||'|'||coalesce(display_name,'')||'|'||publication_revision from public.nfc_menus where id='${menuId}';`).trim();
  const publications = (menuId) => Number(sql(`select count(*) from public.nfc_menu_publications where menu_id='${menuId}';`).trim());
  const content = (displayName, buttons, theme = "DARK", description = "") => JSON.stringify({ displayName, description, theme, buttons });
  const button = (title, destinationUrl, visible = true, type = "WEBSITE") => ({ type, title, destinationUrl, visible });
  const location = (result) => new URL(result.response.headers.get("location"), origin);
  // O React separa nos de texto adjacentes com <!-- --> no HTML do servidor.
  const plain = (html) => html.replaceAll("<!-- -->", "");
  try {
    const client = await login(users.a);
    await choose(client, orgA);
    // ===== Lista e criacao (chave gerada no servidor) =====
    const list = await client.request("/app/nfc/menus");
    assert.equal(list.response.status, 200);
    assert.ok(list.html.includes('aria-current="page"') && list.html.includes(">Menus<") && list.html.includes(">Placas<"), "abas NFC");
    const created = await post(client, "/app/nfc/menus", formFields(list.html, 'name="idempotency_key"'));
    assert.equal(created.response.status, 303);
    const menuId = location(created).pathname.split("/").pop();
    menuIds.push(menuId);
    const identityBase = ensureMenuPhoto(sql, menuId);
    assert.equal(location(created).search, "?status=created");
    assert.equal(row(menuId), "1||0");
    const editor = await client.request(`/app/nfc/menus/${menuId}`);
    assert.equal(editor.response.status, 200);
    assert.ok(plain(editor.html).includes("Informe o nome do estabelecimento.") && plain(editor.html).includes("0 de 10 botões (inclui ocultos)"), "impedimentos e contador");
    const fields = formFields(editor.html, 'name="content"');
    const stateText = (html, id) => plain(html).match(new RegExp(`data-testid="${id}"[^>]*>([^<]*)<`))?.[1] ?? "";
    assert.equal(stateText(editor.html, "state-local"), "Igual ao rascunho salvo.");
    assert.equal(stateText(editor.html, "state-published"), "Nenhuma: este menu ainda não foi publicado.");
    assert.equal(fields.get("base_revision"), "1");
    const path = `/app/nfc/menus/${menuId}`;

    // ===== Salvar incompleto (permitido), normalizado; invalido (nada salvo, texto preservado) =====
    const saved = await post(client, path, fields, { base_revision: "1",
      content: content("  Café Editor ", [button("Site", "https://editor.example.com/"), button("", "", false, "FOOD_MENU")]) });
    assert.equal(saved.response.status, 200);
    assert.ok(saved.html.includes("Rascunho salvo. A versão pública não mudou."), "feedback de salvamento");
    assert.equal(row(menuId), "2|Café Editor|0", "salvo normalizado (NFC e pontas)");
    assert.ok(saved.html.includes("Complete título e endereço dos botões nº 2"), "impedimento do oculto incompleto");
    const invalid = await post(client, path, fields, { base_revision: "2", content: content("Café Editor", [button("Meu título digitado", "http://inseguro.example.com/")]) });
    assert.ok(invalid.html.includes("Alguns campos estão inválidos") && invalid.html.includes('value="http://inseguro.example.com/"')
      && invalid.html.includes('value="Meu título digitado"'), "erro com o texto preservado");
    assert.equal(row(menuId), "2|Café Editor|0", "nada salvo com formato invalido");
    console.log("PASS editor 08D.1: criacao com chave do servidor, rascunho incompleto salvo e normalizado, invalido recusado com texto preservado");

    // ===== Conflito: duas sessoes sobre a mesma base; perdedor mantem o texto, nada sobrescrito =====
    const other = await login(users.multi);
    await choose(other, orgA);
    const otherFields = formFields((await other.request(path)).html, 'name="content"');
    assert.equal(otherFields.get("base_revision"), "2");
    const winner = await post(client, path, fields, { base_revision: "2", content: content("Versão da sessão 1", [button("Site", "https://editor.example.com/")]) });
    assert.ok(winner.html.includes("Rascunho salvo"));
    const loser = await post(other, path, otherFields, { content: content("Versão da sessão 2", [button("Texto não salvo", "https://editor.example.com/b")]) });
    assert.ok(loser.html.includes('data-testid="save-conflict"') && loser.html.includes('value="Texto não salvo"') && loser.html.includes('value="Versão da sessão 2"'),
      "conflito explicado, texto local preservado");
    assert.equal(row(menuId), "3|Versão da sessão 1|0", "versao mais recente intacta");
    console.log("PASS editor 08D.1: conflito real entre duas sessoes -> perdedor mantem o texto, sem sobrescrever (PT409)");

    // ===== Autorizacao e CSRF =====
    const outsider = await login(users.b);
    await choose(outsider, orgB);
    const forged = await post(outsider, path, fields, { base_revision: "3", content: content("Invasor", []) });
    assert.ok([200, 404].includes(forged.response.status));
    assert.equal(row(menuId), "3|Versão da sessão 1|0", "CLIENTE B nao salva menu de A");
    assert.equal((await outsider.request(path)).response.status, 404, "CLIENTE B nao abre o editor de A");
    const csrf = await fetch(`${origin}${path}`, { method: "POST", redirect: "manual", body: (() => { const f = new FormData();
      for (const [k, v] of fields) f.set(k, v); f.set("base_revision", "3"); f.set("content", content("CSRF", [])); return f; })(),
      headers: { Origin: "https://evil.example.com", Cookie: [...client.jar].map(([n, v]) => `${n}=${v}`).join("; ") } });
    await csrf.text();
    assert.notEqual(csrf.status, 303);
    assert.equal(row(menuId), "3|Versão da sessão 1|0", "CSRF (Origin de outro site) recusado sem alterar o rascunho");
    console.log(`PASS editor 08D.1: CLIENTE B negado (editor 404, POST sem efeito); POST de outra origem recusado (HTTP ${csrf.status})`);

    // ===== Pre-visualizacao: fiel ao visitante, privada, avisos fora dela =====
    assert.equal((await blockDestination(admin, { organizationId: orgA, destinationUrl: blockedUrl, idempotencyKey: newDestinationBlockKey(),
      reason: "Golpe reportado no destino" })).status, "CONFIRMED");
    const withNotices = await post(client, path, fields, { base_revision: "3", content: content("Café Editor", [button("Site", "https://editor.example.com/"),
      button("Bloqueado", blockedUrl), button("Oculto", "https://oculto-editor.example.com/", false, "SCHEDULING")]) });
    assert.ok(plain(withNotices.html).includes("Botão nº 2 (Bloqueado): destino bloqueado pela ADSCOM") && plain(withNotices.html).includes("Botão nº 3 (Oculto): oculto"),
      "avisos administrativos no editor (fora da pre-visualizacao)");
    const previewPage = await fetch(`${origin}${path}/previa?v=4`, { headers: { Cookie: [...client.jar].map(([n, v]) => `${n}=${v}`).join("; ") } });
    const previewHtml = await previewPage.text();
    assert.equal(previewPage.status, 200);
    const fresh = await readDraftStatus(users.a.client, menuId);
    const draftIdentity = await readMenuIdentity(users.a.client, menuId);
    assert.equal(draftIdentity.status, "OK");
    const expectedPreview = renderMenuPage(previewMenu(fresh.value.draft, { menuId, identity: { profile: draftIdentity.value.profile, cover: draftIdentity.value.cover } }));
    // Etapa 3 ("Chegada"): o nonce do script proprio muda a cada resposta; o resto e identico.
    const semNonce = (t) => t.replace(/nonce-[A-Za-z0-9+\/=]+'/g, "nonce-N'").replace(/nonce="[A-Za-z0-9+\/=]+"/g, 'nonce="N"');
    assert.equal(semNonce(previewHtml), semNonce(expectedPreview.html), "HTML identico ao do visitante (renderMenuPage), com a identidade do RASCUNHO");
    assert.equal(semNonce(previewPage.headers.get("content-security-policy")), semNonce(expectedPreview.csp.replace("frame-ancestors 'none'", "frame-ancestors 'self'")), "CSP pelo hash dos estilos da propria resposta");
    // M3.2: imagens do rascunho SOMENTE pela rota autenticada; nenhuma URL publica /p/ na previa.
    assert.ok(!previewHtml.includes('src="/p/'), "previa sem rota publica");
    for (const src of previewHtml.matchAll(/<img[^>]*\ssrc="([^"]*)"/g)) assert.match(src[1], new RegExp(`^${path}/identidade/[0-9a-f-]{36}$`));
    assert.ok(!previewHtml.includes("Bloqueado") && !previewHtml.includes("Oculto") && !/pr[eé]-visualiza/i.test(previewHtml), "sem bloqueado, oculto ou marcas");
    assert.match(previewPage.headers.get("cache-control") ?? "", /private/); assert.match(previewPage.headers.get("cache-control") ?? "", /no-store/);
    assert.match(previewPage.headers.get("content-security-policy") ?? "", /frame-ancestors 'self'$/);
    assert.equal(previewPage.headers.get("x-robots-tag"), "noindex, nofollow");
    const outsiderPreview = await fetch(`${origin}${path}/previa`, { headers: { Cookie: [...outsider.jar].map(([n, v]) => `${n}=${v}`).join("; ") } });
    assert.equal(outsiderPreview.status, 404); assert.equal(await outsiderPreview.text(), unavailableBody, "CLIENTE B: pagina neutra, sem rascunho");
    const anonymousPreview = await session().request(`${path}/previa`);
    assert.equal(anonymousPreview.response.status, 307); assert.match(anonymousPreview.response.headers.get("location") ?? "", /\/login$/);
    assert.ok(!anonymousPreview.html.includes("Café Editor"));
    console.log("PASS pre-visualizacao 08D.1: HTML identico ao renderMenuPage sem bloqueados/ocultos/marcas; private no-store, frame-ancestors self; B 404 neutro; anonimo -> login");

    // ===== Revisao e publicacao =====
    const blockedReview = await client.request(`${path}/publicar`);
    assert.ok(blockedReview.html.includes('data-testid="review-impediments"') && !blockedReview.html.includes('data-testid="publish-form"'), "impedimento: sem formulario");
    await post(client, path, fields, { base_revision: "4", content: content("Café Editor", [button("Site", "https://editor.example.com/")]) });
    const plate = (status) => {
      const code = randomBytes(16).toString("base64url");
      plateCodes.push(code);
      return { code, id: sql(`insert into public.nfc_plates(organization_id,public_code,status,created_by) values ('${orgA}','${code}','${status}','${users.admin.id}') returning id;`).trim().split("\n")[0] };
    };
    const review = await client.request(`${path}/publicar`);
    assert.ok(review.html.includes('data-testid="scope-empty"'), "sem placas: alcance vazio explicado");
    const publishFields = formFields(review.html, 'name="base_scope_revision"');
    const noConfirm = await post(client, `${path}/publicar`, publishFields, { confirmation: "" });
    assert.equal(location(noConfirm).search, "?status=confirmation-required");
    const first = await post(client, `${path}/publicar`, publishFields, { confirmation: "confirm" });
    assert.equal(location(first).pathname, path); assert.equal(location(first).search, "?status=published");
    assert.equal(publications(menuId), 1);
    assert.equal(stateText((await client.request(path)).html, "state-published"), "No ar e igual ao rascunho salvo.", "publicada = rascunho salvo");
    // Placas: ACTIVE (publica), INACTIVE e bloqueada (impacto potencial apenas).
    const active = plate("PREPARED"), inactive = plate("INACTIVE"), blockedPlate = plate("PREPARED");
    for (const p of [active, inactive, blockedPlate]) {
      assert.equal((await configurePlateMenu(admin, { plateId: p.id, baseRevision: 0, menuId, idempotencyKey: newPlateMenuIdempotencyKey() })).status, "CONFIRMED");
    }
    assert.equal((await activatePlate(admin, { plateId: active.id, expectedStatus: "PREPARED", baseConfigurationRevision: 1, idempotencyKey: newActivationKey() })).status, "CONFIRMED");
    assert.equal((await blockPlate(admin, { plateId: blockedPlate.id, idempotencyKey: newBlockKey(), reason: "Placa furtada na loja" })).status, "CONFIRMED");
    const publicBefore = await (await fetch(`${origin}/p/${active.code}`)).text();
    assert.ok(publicBefore.includes("<h1>Café Editor</h1>"));
    await post(client, path, fields, { base_revision: "5", content: content("Café Editor v2", [button("Novo", "https://editor.example.com/v2")]) });
    assert.ok((await (await fetch(`${origin}/p/${active.code}`)).text()).includes("<h1>Café Editor</h1>"), "rascunho salvo nao muda a pagina publica");
    assert.equal(stateText((await client.request(path)).html, "state-published"), "No ar. O rascunho salvo tem alterações que ainda não foram publicadas.",
      "editor distingue rascunho salvo da versao publicada");
    const scoped = await client.request(`${path}/publicar`);
    assert.ok(scoped.html.includes('data-testid="review-source"'), "revisao declara que usa o rascunho salvo");
    const scopeText = scoped.html.replaceAll("<!-- -->", "");
    assert.ok(scopeText.includes("Impacto potencial: 3 placas") && scopeText.includes("Disponível ao público logo após publicar: 1 placa"), "impacto x disponibilidade");
    assert.equal((scoped.html.match(/data-testid="scope-plate"/g) ?? []).length, 3, "todas as placas, inclusive INACTIVE e bloqueada");
    assert.ok(scopeText.includes("Não (placa não ativa)") && scopeText.includes("Não (placa bloqueada)") && scopeText.includes(">Sim<"));
    // Mudancas desde a revisao: rascunho e alcance => PT409, nada publicado.
    const reviewed = formFields(scoped.html, 'name="base_scope_revision"');
    await post(other, path, formFields((await other.request(path)).html, 'name="content"'), { content: content("Café Editor v3", [button("Outro", "https://editor.example.com/v3")]) });
    const staleDraft = await post(client, `${path}/publicar`, reviewed, { confirmation: "confirm" });
    assert.equal(location(staleDraft).search, "?status=changed"); assert.equal(publications(menuId), 1);
    const again = formFields((await client.request(`${path}/publicar`)).html, 'name="base_scope_revision"');
    const extra = plate("PREPARED");
    assert.equal((await configurePlateMenu(admin, { plateId: extra.id, baseRevision: 0, menuId, idempotencyKey: newPlateMenuIdempotencyKey() })).status, "CONFIRMED");
    const staleScope = await post(client, `${path}/publicar`, again, { confirmation: "confirm" });
    assert.equal(location(staleScope).search, "?status=changed"); assert.equal(publications(menuId), 1, "alcance mudou: nada publicado");
    const final = await post(client, `${path}/publicar`, formFields((await client.request(`${path}/publicar`)).html, 'name="base_scope_revision"'), { confirmation: "confirm" });
    assert.equal(location(final).search, "?status=published"); assert.equal(publications(menuId), 2);
    assert.ok((await (await fetch(`${origin}/p/${active.code}`)).text()).includes("<h1>Café Editor v3</h1>"), "publicacao confirmada chega a pagina publica");

    // Resultado incerto (UNKNOWN): a tela reconfirma com a MESMA chave e as MESMAS revisoes; nunca duplica.
    const bases = async () => {
      const d = await readDraftStatus(users.a.client, menuId), sc = await readMenuScope(users.a.client, menuId);
      return { d: d.value.menu.draftRevision, p: d.value.menu.publicationRevision, s: sc.value.scopeRevision, i: identityBase, l: 0 };
    };
    const unknownUrl = (key, b) => `${path}/publicar?unknown=1&key=${key}&d=${b.d}&p=${b.p}&s=${b.s}&i=${b.i}&l=${b.l}`;
    // (a) A publicacao incerta FOI gravada (resposta perdida): reconfirmar reconhece a chave, sem nova publicacao.
    await post(client, path, fields, { base_revision: "7", content: content("Café Editor v4", [button("Quatro", "https://editor.example.com/v4")]) });
    const lostBases = await bases();
    const lostKey = newMenuIdempotencyKey("publish");
    assert.equal((await publishMenu(users.a.client, { menuId, baseDraftRevision: lostBases.d, basePublicationRevision: lostBases.p,
      baseScopeRevision: lostBases.s, baseIdentityRevision: lostBases.i, baseLocationIdentityRevision: lostBases.l, idempotencyKey: lostKey })).status, "CONFIRMED");
    assert.equal(publications(menuId), 3);
    const unknownPage = await client.request(unknownUrl(lostKey, lostBases));
    assert.ok(unknownPage.html.includes('data-testid="publish-unknown"') && plain(unknownPage.html).includes("Confirmar novamente"));
    const unknownFields = formFields(unknownPage.html, 'name="base_scope_revision"');
    assert.deepEqual([unknownFields.get("idempotency_key"), unknownFields.get("base_draft_revision"), unknownFields.get("base_publication_revision"),
      unknownFields.get("base_scope_revision"), unknownFields.get("base_identity_revision"), unknownFields.get("base_location_identity_revision")],
      [lostKey, String(lostBases.d), String(lostBases.p), String(lostBases.s), String(lostBases.i), String(lostBases.l)], "mesma chave e mesmas revisoes");
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const retried = await post(client, `${path}/publicar`, unknownFields, { confirmation: "confirm" });
      assert.equal(location(retried).search, "?status=published");
    }
    assert.equal(publications(menuId), 3, "reconfirmacoes reconhecem a chave: nenhuma publicacao duplicada");
    // (b) A publicacao incerta NAO foi gravada: a reconfirmacao publica uma unica vez.
    await post(client, path, fields, { base_revision: "8", content: content("Café Editor v5", [button("Cinco", "https://editor.example.com/v5")]) });
    const pendingBases = await bases();
    const pendingKey = newMenuIdempotencyKey("publish");
    const pendingFields = formFields((await client.request(unknownUrl(pendingKey, pendingBases))).html, 'name="base_scope_revision"');
    assert.equal(pendingFields.get("idempotency_key"), pendingKey);
    for (let attempt = 0; attempt < 2; attempt += 1) await post(client, `${path}/publicar`, pendingFields, { confirmation: "confirm" });
    assert.equal(publications(menuId), 4, "nao gravada antes: exatamente uma publicacao apos duas reconfirmacoes");
    // Chave adulterada na URL: tratada como nova revisao (sem modo incerto, nova chave).
    const tampered = await client.request(`${path}/publicar?unknown=1&key=outra-chave&d=1&p=0&s=0`);
    assert.ok(!tampered.html.includes('data-testid="publish-unknown"'));
    assert.notEqual(formFields(tampered.html, 'name="base_scope_revision"').get("idempotency_key"), "outra-chave");
    console.log("PASS idempotencia 08D.1: UNKNOWN reconfirma com a mesma chave e revisoes (gravada antes: 0 novas; nao gravada: 1 unica); chave adulterada ignorada");
    console.log("PASS estados 08D.1: na tela x rascunho salvo x versao publicada; revisao declara o rascunho salvo");
    console.log("PASS publicacao 08D.1: impedimento sem formulario; confirmacao exigida; alcance com 3 placas (impacto x disponibilidade); rascunho e alcance alterados -> changed sem publicar; publica com as revisoes apresentadas");

    // ADMIN com a empresa selecionada tambem edita (Opcao A).
    const adminBrowser = await login(users.admin);
    await choose(adminBrowser, orgA);
    assert.equal((await adminBrowser.request(path)).response.status, 200);
  } finally {
    const plates = plateCodes.map(code => `'${code}'`).join(",") || "''";
    const menus = menuIds.map(id => `'${id}'`).join(",") || "'00000000-0000-0000-0000-000000000000'";
    sql(`begin;
      alter table public.nfc_security_blocks disable trigger nfc_security_blocks_guard;
      delete from public.nfc_security_blocks where organization_id = '${orgA}' and (destination_url = '${blockedUrl}'
        or plate_id in (select id from public.nfc_plates where public_code in (${plates})));
      alter table public.nfc_security_blocks enable trigger nfc_security_blocks_guard;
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
      update public.nfc_menus set current_publication_id = null, publication_revision = 0 where id in (${menus});
      delete from public.nfc_menu_publication_buttons where publication_id in (select id from public.nfc_menu_publications where menu_id in (${menus}));
      delete from public.nfc_menu_publications where menu_id in (${menus});
      delete from public.nfc_menu_draft_buttons where menu_id in (${menus});
      delete from public.nfc_menus where id in (${menus});
      alter table public.nfc_menu_publication_buttons enable trigger nfc_menu_publication_buttons_immutable;
      alter table public.nfc_menu_publications enable trigger nfc_menu_publications_immutable;
      alter table public.nfc_menus enable trigger nfc_menus_guard;
      commit;`);
    assert.equal(sql(`select (select count(*) from public.nfc_menus where id in (${menus})) + (select count(*) from public.nfc_plates where public_code in (${plates}))
      + (select count(*) from public.nfc_security_blocks where organization_id = '${orgA}' and destination_url = '${blockedUrl}');`).trim(), "0");
    console.log("Fixtures do editor de menus (UI) removidas do banco local.");
  }
}
