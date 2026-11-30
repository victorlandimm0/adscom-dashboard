// Somente fixtures do harness local (08D.2). Associacao de Menu Digital pela tela da placa, por HTML SSR e POSTs reais
// de Server Actions: selecionar -> revisar -> confirmar (caixa marcada), troca de menu, volta ao DIRECT com sugestao
// editavel, permissoes CLIENTE x ADMIN, PT422/PT423/PT409/42501, UNKNOWN sem duplicar, CSRF, isolamento e concorrencia.
import assert from "node:assert/strict";
import { ensureMenuPhoto, locationIdentityBase } from "./test-identity-fixture.mjs";
import { randomBytes } from "node:crypto";
import { createMenu, newMenuIdempotencyKey, publishMenu, saveMenuDraft } from "../src/lib/nfc/menus.ts";
import { configurePlateMenu, newPlateMenuIdempotencyKey } from "../src/lib/nfc/plate-menu-configuration.ts";
import { configurePlateDirect, newIdempotencyKey } from "../src/lib/nfc/plate-configuration.ts";
import { blockDestination, newDestinationBlockKey } from "../src/lib/nfc/plate-blocks.ts";
import { menuReviewSearch } from "../src/lib/nfc/plate-menu-flow.ts";

const origin = "http://127.0.0.1:3106";

export async function testNfcPlateMenuModeUi({ users, orgA, orgB, sql, login, formFields, choose }) {
  const admin = users.admin.client;
  const menuIds = [];
  const plateIds = [];
  const success = (result) => { assert.equal(result.error?.code ?? null, null, JSON.stringify(result.error)); return result.data; };
  const plain = (html) => html.replaceAll("<!-- -->", "").replaceAll("&quot;", '"');
  const post = (browser, path, fields, values = {}, remove = []) => {
    const form = new FormData();
    for (const [key, value] of fields) form.set(key, value);
    for (const [key, value] of Object.entries(values)) form.set(key, value);
    for (const key of remove) form.delete(key);
    return browser.request(path, form);
  };
  const location = (result) => {
    assert.equal(result.response.status, 303, `Server Action deve redirecionar (HTTP ${result.response.status})`);
    return new URL(result.response.headers.get("location"), origin);
  };
  const statusOf = (result) => location(result).searchParams.get("status");
  const configs = (plateId) => sql(`select string_agg(revision||':'||mode||':'||coalesce(menu_id::text, destination_url), ',' order by revision)
    from public.nfc_plate_configurations where plate_id='${plateId}';`).trim();
  const scope = (menuId) => Number(sql(`select scope_revision from public.nfc_menus where id='${menuId}';`).trim());
  const publicPage = async (code) => {
    const response = await fetch(`${origin}/p/${code}`, { redirect: "manual" });
    return { status: response.status, location: response.headers.get("location"), html: await response.text() };
  };
  const button = (title, destinationUrl) => ({ position: 1, type: "WEBSITE", title, destinationUrl, visible: true });
  const newMenu = async (organizationId, displayName, url, publish = true) => {
    const created = await createMenu(admin, { organizationId, idempotencyKey: newMenuIdempotencyKey("create") });
    assert.equal(created.status, "CONFIRMED");
    const menuId = created.menu.id;
    menuIds.push(menuId);
    await saveDraft(menuId, displayName, url);
    if (publish) {
      const menu = success(await admin.from("nfc_menus").select("draft_revision, publication_revision, scope_revision").eq("id", menuId).single());
      assert.equal((await publishMenu(admin, { menuId, baseDraftRevision: menu.draft_revision, basePublicationRevision: menu.publication_revision,
        baseScopeRevision: menu.scope_revision, baseIdentityRevision: ensureMenuPhoto(sql, menuId), baseLocationIdentityRevision: locationIdentityBase(sql, menuId), idempotencyKey: newMenuIdempotencyKey("publish") })).status, "CONFIRMED");
    }
    return menuId;
  };
  const saveDraft = async (menuId, displayName, url) => {
    const menu = success(await admin.from("nfc_menus").select("draft_revision").eq("id", menuId).single());
    assert.equal((await saveMenuDraft(admin, { menuId, baseRevision: menu.draft_revision,
      content: { displayName, description: null, theme: "LIGHT", buttons: [button("Site", url)] } })).status, "CONFIRMED");
  };
  const insertPlate = (organizationId, status) => {
    const code = randomBytes(16).toString("base64url");
    const id = sql(`insert into public.nfc_plates(organization_id,public_code,status,created_by)
      values ('${organizationId}','${code}','${status}','${users.admin.id}') returning id;`).trim().split("\n")[0];
    plateIds.push(id);
    return { id, code, path: `/app/nfc/${id}` };
  };
  // Selecionar -> revisar: nunca altera a configuracao; devolve a pagina de revisao e o formulario de confirmacao.
  const reviewMenu = async (browser, plate, menuId) => {
    const before = configs(plate.id);
    const url = location(await post(browser, plate.path, formFields((await browser.request(plate.path)).html, 'name="menu_id"'), { menu_id: menuId }));
    assert.equal(url.pathname, plate.path);
    assert.equal(url.searchParams.get("step"), "menu-review");
    assert.equal(url.searchParams.get("menu"), menuId);
    assert.match(url.searchParams.get("key"), /^plate-menu-[0-9a-f-]{36}$/);
    assert.equal(configs(plate.id), before, "Revisar nao altera a placa");
    const page = await browser.request(url.pathname + url.search);
    assert.equal(page.response.status, 200);
    assert.ok(page.html.includes('data-testid="menu-review"'), "pagina de revisao do menu");
    return { url, html: plain(page.html), form: formFields(page.html, 'data-testid="menu-confirmation"') };
  };

  try {
    // ===== Fixtures: menus publicados (um com rascunho alterado), um nunca publicado, um com destino bloqueado, um de B =====
    const menuOne = await newMenu(orgA, "Menu Placa Um", "https://d2-um.example.com/");
    await saveDraft(menuOne, "Rascunho Um Alterado", "https://d2-um.example.com/");
    const menuTwo = await newMenu(orgA, "Menu Placa Dois", "https://d2-dois.example.com/");
    const draftOnly = await newMenu(orgA, "Menu Só Rascunho", "https://d2-rascunho.example.com/", false);
    const menuBlocked = await newMenu(orgA, "Menu Placa Bloqueado", "https://d2-bloq.example.com/");
    const menuB = await newMenu(orgB, "Menu Empresa B", "https://d2-b.example.com/");
    assert.equal((await blockDestination(admin, { organizationId: orgA, destinationUrl: "https://d2-bloq.example.com/",
      idempotencyKey: newDestinationBlockKey(), reason: "Golpe reportado no destino" })).status, "CONFIRMED");
    const active = insertPlate(orgA, "ACTIVE");
    const prepared = insertPlate(orgA, "PREPARED");
    const directUrl = "https://d2-direto.example.com/";
    assert.equal((await configurePlateDirect(users.a.client, { plateId: active.id, baseRevision: 0, idempotencyKey: newIdempotencyKey(),
      destinationUrl: directUrl })).status, "CONFIRMED");

    // ===== CLIENTE A, placa ACTIVE: lista somente menus publicados da empresa, pelo nome PUBLICADO =====
    const client = await login(users.a);
    await choose(client, orgA);
    const page = plain((await client.request(active.path)).html);
    assert.ok(page.includes('data-testid="menu-mode"') && page.includes("Usar um Menu Digital"));
    assert.ok(page.includes("acompanha as próximas publicações dele"), "informa que a placa segue a publicacao vigente e as futuras");
    for (const id of [menuOne, menuTwo, menuBlocked]) assert.ok(page.includes(`value="${id}"`), `menu publicado listado: ${id}`);
    assert.ok(!page.includes(draftOnly) && !page.includes(menuB) && !page.includes("Menu Empresa B"), "sem rascunho-somente nem menu de B");
    assert.ok(page.includes("Menu Placa Um") && !page.includes("Rascunho Um Alterado"), "nome da publicacao vigente, nao do rascunho");
    assert.ok(page.includes('data-testid="menu-option-draft"'), "aviso de rascunho com alteracoes nao publicadas");
    assert.ok(!page.includes('data-testid="menu-admin-note"'), "placa ativa: sem nota de ativacao");

    // Revisar e confirmar: sem a caixa marcada, volta a MESMA revisao sem chamar a RPC.
    const scopesBefore = [scope(menuOne), scope(menuTwo)];
    const first = await reviewMenu(client, active, menuOne);
    assert.ok(first.html.includes("Menu Digital — Menu Placa Um") && first.html.includes(`Hoje</dt><dd class="break-all" data-testid="menu-review-current">${directUrl}`));
    assert.ok(first.html.includes('data-testid="menu-review-follows"') && first.html.includes('data-testid="menu-review-draft"'));
    assert.ok(first.html.includes("a mudança vale para o próximo acesso à página pública"));
    assert.ok(first.html.includes("Confirmo usar este menu nesta placa."));
    const unchecked = location(await post(client, active.path, first.form, {}, ["confirmation"]));
    assert.equal(unchecked.searchParams.get("status"), "menu-confirmation-required");
    assert.equal(unchecked.searchParams.get("key"), first.url.searchParams.get("key"), "sem confirmacao: mesma chave");
    assert.equal(configs(active.id), `1:DIRECT:${directUrl}`, "sem confirmacao nada muda");
    // Validacao no SERVIDOR: valores manipulados (vazio, outro texto ou caixa alta) tambem nao chamam a RPC.
    for (const forgedConfirmation of ["", "sim", "on", "CONFIRM"]) {
      assert.equal(statusOf(await post(client, active.path, first.form, { confirmation: forgedConfirmation })), "menu-confirmation-required", forgedConfirmation);
    }
    const firstKey = first.url.searchParams.get("key");
    assert.equal(sql(`select count(*) from public.nfc_plate_configurations where idempotency_key='${firstKey}';`).trim(), "0", "chave nunca registrada");
    assert.equal(configs(active.id), `1:DIRECT:${directUrl}`, "pedido valido sem confirmacao: a RPC nao foi executada (ela teria gravado)");
    // A mesma chave ainda e NOVA para o banco: a primeira confirmacao real grava (COMMITTED), nao e replay.
    assert.equal(statusOf(await post(client, active.path, first.form)), "menu-configured");
    assert.equal(configs(active.id), `1:DIRECT:${directUrl},2:MENU:${menuOne}`);
    assert.deepEqual([scope(menuOne), scope(menuTwo)], [scopesBefore[0] + 1, scopesBefore[1]], "escopo do menu associado incrementado");
    const live = await publicPage(active.code);
    assert.ok(live.status === 200 && live.html.includes("<h1>Menu Placa Um</h1>") && !live.html.includes("Rascunho Um Alterado"), "pagina publica: versao publicada");
    // Reenvio da mesma confirmacao: reconhecido pela chave, sem duplicar.
    assert.equal(statusOf(await post(client, active.path, first.form)), "menu-replayed");
    assert.equal(configs(active.id), `1:DIRECT:${directUrl},2:MENU:${menuOne}`);
    console.log("PASS associacao 08D.2: CLIENTE em placa ACTIVE; lista so publicados (nome publicado, aviso de rascunho); caixa obrigatoria; replay sem duplicar; pagina publica atualizada");

    // ===== Troca de menu: ambos os escopos incrementados; menu em uso nao e opcao =====
    const inMenu = plain((await client.request(active.path)).html);
    assert.match(inMenu, /data-testid="current-destination"[^>]*>Menu Placa Um</);
    assert.ok(inMenu.includes("Trocar o Menu Digital") && inMenu.includes("Menu Placa Um (em uso nesta placa)"));
    const optionTag = (html, id) => html.match(new RegExp(`<input[^>]*value="${id}"[^>]*>`))?.[0] ?? "";
    assert.ok(optionTag(inMenu, menuOne).includes("disabled") && !optionTag(inMenu, menuTwo).includes("disabled"), "menu em uso desabilitado");
    const switchScopes = [scope(menuOne), scope(menuTwo)];
    const second = await reviewMenu(client, active, menuTwo);
    assert.ok(second.html.includes('data-testid="menu-review-switch"') && second.html.includes("Menu Digital — Menu Placa Um"));
    assert.equal(statusOf(await post(client, active.path, second.form)), "menu-configured");
    assert.deepEqual([scope(menuOne), scope(menuTwo)], [switchScopes[0] + 1, switchScopes[1] + 1], "troca: escopo dos dois menus");
    assert.ok((await publicPage(active.code)).html.includes("<h1>Menu Placa Dois</h1>"));
    console.log("PASS troca 08D.2: menu em uso desabilitado; troca incrementa o escopo dos dois menus; pagina publica segue o novo menu");

    // ===== Recusas do banco: PT409 (revisao), PT423 (todos bloqueados), PT422 (nao publicado), 42501 (outra empresa) =====
    const stale = await reviewMenu(client, active, menuOne);
    assert.equal((await configurePlateMenu(users.a.client, { plateId: active.id, baseRevision: 3, menuId: menuOne,
      idempotencyKey: newPlateMenuIdempotencyKey() })).status, "CONFIRMED", "mudanca concorrente");
    assert.equal(statusOf(await post(client, active.path, stale.form)), "menu-revision-conflict");
    assert.ok(plain((await client.request(stale.url.pathname + stale.url.search)).html).includes('data-testid="stale-review"'), "revisao vencida nao oferece confirmar");
    const before = configs(active.id);
    const blocked = await reviewMenu(client, active, menuBlocked);
    assert.equal(statusOf(await post(client, active.path, blocked.form)), "menu-blocked");
    const forgedReview = await post(client, active.path, formFields((await client.request(active.path)).html, 'name="menu_id"'), { menu_id: draftOnly });
    assert.equal(statusOf(forgedReview), "menu-unavailable", "revisar menu nao publicado");
    assert.equal(statusOf(await post(client, active.path, formFields((await client.request(active.path)).html, 'name="menu_id"'), { menu_id: menuB })), "menu-unavailable");
    const current = Number(sql(`select configuration_revision from public.nfc_plates where id='${active.id}';`).trim());
    const forged = (menuId) => post(client, active.path, blocked.form, { menu_id: menuId, base_revision: String(current), idempotency_key: newPlateMenuIdempotencyKey() });
    assert.equal(statusOf(await forged(draftOnly)), "menu-unavailable", "PT422 com menu nao publicado forjado");
    assert.equal(statusOf(await forged(menuB)), "menu-forbidden", "42501 com menu de outra empresa forjado");
    assert.equal(statusOf(await post(client, active.path, blocked.form, { idempotency_key: "cfg-forjada" })), "menu-invalid");
    assert.equal(configs(active.id), before, "recusas nao alteram a placa");
    const feedback = plain((await client.request(`${active.path}?status=menu-blocked`)).html);
    assert.ok(feedback.includes("indisponíveis por segurança") && !feedback.includes("Golpe"), "sem motivo do bloqueio");
    console.log("PASS recusas 08D.2: PT409 revisao vencida; PT423 menu so com destinos bloqueados; PT422 nao publicado; 42501 outra empresa; chave invalida; nada alterado");

    // ===== Resultado incerto (UNKNOWN): mesma chave e mesma base, uma unica alteracao =====
    const base = Number(sql(`select configuration_revision from public.nfc_plates where id='${active.id}';`).trim());
    const pendingKey = newPlateMenuIdempotencyKey();
    const unknownPage = await client.request(active.path + menuReviewSearch({ menuId: menuTwo, baseRevision: base, idempotencyKey: pendingKey }, true));
    assert.ok(unknownPage.html.includes('data-testid="menu-unknown-result"') && plain(unknownPage.html).includes("Confirmar novamente"));
    const unknownForm = formFields(unknownPage.html, 'data-testid="menu-confirmation"');
    assert.deepEqual([unknownForm.get("idempotency_key"), unknownForm.get("base_revision")], [pendingKey, String(base)], "mesma chave e base");
    const results = [];
    for (let attempt = 0; attempt < 2; attempt += 1) results.push(statusOf(await post(client, active.path, unknownForm)));
    assert.deepEqual(results, ["menu-configured", "menu-replayed"]);
    assert.equal(configs(active.id).split(",").length, base + 1, "duas reconfirmacoes: exatamente uma configuracao nova");
    const tampered = await client.request(`${active.path}?step=menu-review&menu=${menuTwo}&base=${base + 1}&key=cfg-outra&result=unknown`);
    assert.ok(!tampered.html.includes('data-testid="menu-unknown-result"') && !tampered.html.includes('data-testid="menu-review"')
      && !tampered.html.includes('value="cfg-outra"'), "chave adulterada ignorada: sem revisao nem formulario com a chave");
    console.log("PASS idempotencia 08D.2: UNKNOWN reconfirma com a mesma chave/base (1 alteracao, depois replay); chave adulterada ignorada");

    // UNKNOWN cuja operacao FOI gravada e a placa avancou depois: a chave original reconcilia (replay), sem duplicar nem mexer no alcance.
    const lostBase = Number(sql(`select configuration_revision from public.nfc_plates where id='${active.id}';`).trim());
    const lostKey = newPlateMenuIdempotencyKey();
    assert.equal((await configurePlateMenu(users.a.client, { plateId: active.id, baseRevision: lostBase, menuId: menuOne, idempotencyKey: lostKey })).status,
      "CONFIRMED", "operacao gravada com resposta perdida");
    assert.equal((await configurePlateMenu(users.a.client, { plateId: active.id, baseRevision: lostBase + 1, menuId: menuTwo,
      idempotencyKey: newPlateMenuIdempotencyKey() })).status, "CONFIRMED", "a placa avanca depois");
    const advanced = configs(active.id), advancedScopes = [scope(menuOne), scope(menuTwo)];
    const lostPage = await client.request(active.path + menuReviewSearch({ menuId: menuOne, baseRevision: lostBase, idempotencyKey: lostKey }, true));
    assert.ok(lostPage.html.includes('data-testid="menu-unknown-result"') && lostPage.html.includes('data-testid="menu-unknown-changed"'),
      "UNKNOWN segue reconfirmavel com a revisao vencida, com aviso");
    const lostForm = formFields(lostPage.html, 'data-testid="menu-confirmation"');
    assert.deepEqual([lostForm.get("idempotency_key"), lostForm.get("base_revision")], [lostKey, String(lostBase)], "chave e base ORIGINAIS");
    for (let attempt = 0; attempt < 2; attempt += 1) assert.equal(statusOf(await post(client, active.path, lostForm)), "menu-replayed");
    assert.equal(configs(active.id), advanced, "reconciliacao sem nova configuracao e sem desfazer a mudanca posterior");
    assert.deepEqual([scope(menuOne), scope(menuTwo)], advancedScopes, "reconciliacao sem alterar alcance");
    // UNKNOWN NAO gravado com base vencida: PT409, nada muda. Revisao comum vencida: sem formulario e PT409 se forjada.
    const notStored = await client.request(active.path + menuReviewSearch({ menuId: menuOne, baseRevision: lostBase, idempotencyKey: newPlateMenuIdempotencyKey() }, true));
    assert.equal(statusOf(await post(client, active.path, formFields(notStored.html, 'data-testid="menu-confirmation"'))), "menu-revision-conflict");
    const staleNew = await client.request(active.path + menuReviewSearch({ menuId: menuOne, baseRevision: lostBase, idempotencyKey: newPlateMenuIdempotencyKey() }));
    assert.ok(staleNew.html.includes('data-testid="stale-review"') && !staleNew.html.includes('data-testid="menu-confirmation"'), "revisao vencida sem confirmar");
    assert.equal(statusOf(await post(client, active.path, lostForm, { idempotency_key: newPlateMenuIdempotencyKey() })), "menu-revision-conflict",
      "nova confirmacao com revisao vencida: PT409");
    assert.equal(configs(active.id), advanced);
    assert.deepEqual([scope(menuOne), scope(menuTwo)], advancedScopes);
    console.log("PASS UNKNOWN x revisao vencida 08D.2: chave original reconcilia apos a placa avancar (replay x2, sem duplicar nem alterar alcance); chave nova ou nao gravada com base vencida -> PT409");

    // ===== Volta ao DIRECT: ultimo destino direto apenas como sugestao editavel =====
    const back = plain((await client.request(active.path)).html);
    assert.ok(back.includes("Voltar para destino direto") && back.includes('data-testid="direct-suggestion"'));
    const directForm = formFields(back, 'id="destination_url"');
    assert.equal(directForm.get("destination_url"), directUrl, "sugestao preenchida, nao publicada");
    assert.equal(configs(active.id).split(",").at(-1).split(":")[1], "MENU", "sugestao nao restaura nada sozinha");
    const menuScope = scope(menuTwo);
    const directReview = location(await post(client, active.path, directForm, { destination_url: "https://d2-novo-direto.example.com/" }));
    assert.equal(directReview.searchParams.get("step"), "review");
    const publishForm = formFields((await client.request(directReview.pathname + directReview.search)).html, 'name="confirmation"');
    assert.equal(statusOf(await post(client, active.path, publishForm)), "published");
    assert.equal(configs(active.id).split(",").at(-1).split(":").slice(1).join(":"), "DIRECT:https://d2-novo-direto.example.com/", "destino editado publicado");
    assert.equal(scope(menuTwo), menuScope + 1, "sair do MENU incrementa o escopo do menu anterior");
    const redirected = await publicPage(active.code);
    assert.deepEqual([redirected.status, redirected.location], [302, "https://d2-novo-direto.example.com/"]);
    assert.ok(!plain((await client.request(active.path)).html).includes('data-testid="direct-suggestion"'), "em DIRECT nao ha sugestao");
    console.log("PASS volta ao DIRECT 08D.2: ultimo destino direto sugerido e editavel; revisao + confirmacao; escopo do menu anterior; 302 publico");

    // ===== Permissoes: CLIENTE em placa PREPARED (oculto e recusado) x ADMIN (permitido, nada publico ate a ativacao) =====
    const hidden = plain((await client.request(prepared.path)).html);
    assert.ok(hidden.includes('data-testid="configuration-unavailable"') && !hidden.includes('data-testid="menu-mode"'), "secao oculta para CLIENTE");
    const reviewTemplate = formFields((await client.request(active.path)).html, 'name="menu_id"');
    assert.equal(statusOf(await post(client, prepared.path, reviewTemplate, { plate_id: prepared.id, menu_id: menuOne })), "menu-not-allowed");
    assert.equal(statusOf(await post(client, prepared.path, blocked.form, { plate_id: prepared.id, menu_id: menuOne, base_revision: "0",
      idempotency_key: newPlateMenuIdempotencyKey() })), "menu-not-allowed");
    assert.equal(configs(prepared.id), "", "CLIENTE nao associa placa PREPARED");
    const adminBrowser = await login(users.admin);
    await choose(adminBrowser, orgA);
    const adminPage = plain((await adminBrowser.request(prepared.path)).html);
    assert.ok(adminPage.includes('data-testid="menu-admin-note"') && adminPage.includes("Nada fica público até a ativação."));
    const adminReview = await reviewMenu(adminBrowser, prepared, menuOne);
    assert.ok(adminReview.html.includes("nada fica público até a ativação pela equipe ADSCOM"));
    assert.equal(statusOf(await post(adminBrowser, prepared.path, adminReview.form)), "menu-configured");
    assert.equal(configs(prepared.id), `1:MENU:${menuOne}`);
    assert.equal((await publicPage(prepared.code)).status, 404, "PREPARED em MENU nao e publica");
    console.log("PASS permissoes 08D.2: CLIENTE em PREPARED sem secao e POST forjado recusado; ADMIN associa PREPARED com aviso, sem endereco publico");

    // ===== Isolamento (CLIENTE B) e CSRF =====
    const outsider = await login(users.b);
    await choose(outsider, orgB);
    assert.equal((await outsider.request(active.path)).response.status, 404);
    const isolation = configs(active.id);
    const outsiderPost = await post(outsider, active.path, blocked.form, { menu_id: menuOne, base_revision: String(isolation.split(",").length),
      idempotency_key: newPlateMenuIdempotencyKey() });
    assert.ok([200, 303, 404].includes(outsiderPost.response.status));
    if (outsiderPost.response.status === 303) assert.equal(location(outsiderPost).search, "?status=unavailable");
    const csrf = await fetch(`${origin}${active.path}`, { method: "POST", redirect: "manual", body: (() => { const form = new FormData();
      for (const [key, value] of blocked.form) form.set(key, value);
      form.set("menu_id", menuOne); form.set("base_revision", String(isolation.split(",").length)); form.set("idempotency_key", newPlateMenuIdempotencyKey());
      return form; })(), headers: { Origin: "https://evil.example.com", Cookie: [...client.jar].map(([n, v]) => `${n}=${v}`).join("; ") } });
    await csrf.text();
    assert.notEqual(csrf.status, 303);
    assert.equal(configs(active.id), isolation, "CLIENTE B e CSRF nao alteram a placa");
    console.log(`PASS isolamento 08D.2: CLIENTE B sem acesso (pagina 404, POST sem efeito); POST de outra origem recusado (HTTP ${csrf.status})`);

    // ===== Concorrencia: duas confirmacoes com a mesma base -> uma vence, a outra PT409; mesma chave em paralelo -> 1 alteracao =====
    const raceBase = Number(sql(`select configuration_revision from public.nfc_plates where id='${active.id}';`).trim());
    const [raceOne, raceTwo] = await Promise.all([reviewMenu(client, active, menuOne), reviewMenu(client, active, menuTwo)]);
    const raced = (await Promise.all([post(client, active.path, raceOne.form), post(client, active.path, raceTwo.form)])).map(statusOf).sort();
    assert.deepEqual(raced, ["menu-configured", "menu-revision-conflict"], `uma vence, a outra conflita: ${raced}`);
    assert.equal(configs(active.id).split(",").length, raceBase + 1);
    const sameKey = await reviewMenu(client, active, (configs(active.id).endsWith(menuOne) ? menuTwo : menuOne));
    const parallel = (await Promise.all([1, 2, 3].map(() => post(client, active.path, sameKey.form)))).map(statusOf);
    assert.equal(parallel.filter(s => s === "menu-configured").length, 1, `mesma chave: ${parallel}`);
    assert.ok(parallel.every(s => s === "menu-configured" || s === "menu-replayed"), `${parallel}`);
    assert.equal(configs(active.id).split(",").length, raceBase + 2, "mesma chave em paralelo: uma unica alteracao");
    console.log("PASS concorrencia 08D.2: bases iguais -> 1 vence e 1 PT409; mesma chave em paralelo x3 -> 1 alteracao e replays");
  } finally {
    const plates = plateIds.map(id => `'${id}'`).join(",") || "null";
    const menus = menuIds.map(id => `'${id}'`).join(",") || "null";
    sql(`begin;
      alter table public.nfc_security_blocks disable trigger nfc_security_blocks_guard;
      delete from public.nfc_security_blocks where organization_id = '${orgA}' and destination_url like 'https://d2-%';
      alter table public.nfc_security_blocks enable trigger nfc_security_blocks_guard;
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
    assert.equal(sql(`select (select count(*) from public.nfc_plates where id in (${plates})) + (select count(*) from public.nfc_menus where id in (${menus}))
      + (select count(*) from public.nfc_security_blocks where organization_id = '${orgA}' and destination_url like 'https://d2-%');`).trim(), "0");
    console.log("Fixtures da associacao de menus pela placa (08D.2) removidas do banco local.");
  }
}
