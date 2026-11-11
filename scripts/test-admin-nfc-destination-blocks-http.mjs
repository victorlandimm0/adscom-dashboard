// Somente fixtures do harness local; nenhuma URL/credencial remota é aceita aqui.
// Bloqueio/desbloqueio de DESTINOS em /admin/empresas/[id] e mensagem aprovada no /app do CLIENTE.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { configurePlateDirect, newIdempotencyKey } from "../src/lib/nfc/plate-configuration.ts";
import { blockDestination, newDestinationBlockKey } from "../src/lib/nfc/plate-blocks.ts";
import { pendingBlockCookie, readPendingCookieKey, sealPendingBlock } from "../src/lib/nfc/pending-block-cookie.ts";

const origin = "http://127.0.0.1:3106";
const reason = "Phishing denunciado no destino";
const X = "https://phish.example.com/login?ref=nfc";

export async function testAdminNfcDestinationBlocksUi({ users, orgA, orgB, sql, session, login, formFields, pendingSecret }) {
  const organizations = `'${orgA}','${orgB}'`;
  const path = `/admin/empresas/${orgA}`;
  const insertPlate = (organizationId, status) => sql(`insert into public.nfc_plates(organization_id,public_code,status,created_by)
    values ('${organizationId}','${randomBytes(16).toString("base64url")}','${status}','${users.admin.id}') returning id;`).trim().split("\n")[0];
  const configure = async (plateId, destinationUrl) => {
    const result = await configurePlateDirect(users.admin.client, { plateId, baseRevision: 0, idempotencyKey: newIdempotencyKey(), destinationUrl });
    assert.equal(result.status, "CONFIRMED");
  };
  const code = (id) => sql(`select public_code from public.nfc_plates where id='${id}';`).trim();
  const episodes = () => sql(`select destination_url||'|'||affected_plates_at_apply||'|'||(released_at is null)
    from public.nfc_security_blocks where organization_id in (${organizations}) and target_type='DESTINATION' order by applied_at, id;`).trim();
  const openId = (organizationId, url) => sql(`select id from public.nfc_security_blocks where organization_id='${organizationId}'
    and target_type='DESTINATION' and destination_url='${url}' and released_at is null;`).trim();
  const post = (browser, url, template, values = {}) => {
    const form = new FormData();
    for (const [key, value] of template) form.set(key, value);
    for (const [key, value] of Object.entries(values)) form.set(key, value);
    return browser.request(url, form);
  };
  const location = (result) => {
    assert.equal(result.response.status, 303, "Server Action deve redirecionar");
    const value = result.response.headers.get("location");
    assert.ok(!/Phishing|phish\.example/.test(decodeURIComponent(value)), "Motivo e URL bloqueada nunca vão para a URL de retorno");
    return new URL(value, origin);
  };
  const expectStatus = (result, status, pathname = path) => {
    const url = location(result);
    assert.equal(url.pathname, pathname);
    assert.equal(url.search, `?status=${status}`);
  };
  const unchecked = (fields) => { fields.delete("confirmation"); return fields; };
  const blockForm = (html) => unchecked(formFields(html, 'id="destination-block-url"'));
  const unblockForm = (html, blockId) => unchecked(formFields(html, `name="expected_block_id" value="${blockId}"/><input type="hidden" name="idempotency_key" value="dub-`));
  const activationReviewForm = (html, plateId) => formFields(html, `name="plate_id" value="${plateId}"/><button`);

  try {
    const P = insertPlate(orgA, "PREPARED"), Q = insertPlate(orgA, "ACTIVE"), C = insertPlate(orgA, "ACTIVE"), PB = insertPlate(orgB, "PREPARED");
    for (const id of [P, Q, PB]) await configure(id, X);
    await configure(C, "https://ok.example.com/");
    const admin = await login(users.admin);
    const initial = await admin.request(path);
    assert.ok(initial.html.includes('data-testid="destination-blocks-empty"') && initial.html.includes(">Bloquear destino<"));
    activationReviewForm(initial.html, P);

    // Validação: confirmação, URL canônica (F3), motivo e chave.
    const template = blockForm(initial.html);
    expectStatus(await post(admin, path, template, { destination_url: X, reason }), "block-confirmation-required");
    for (const bad of ["https://phish.example.com/%6Cogin", "https://Phish.example.com/login", "http://phish.example.com/login", "https://phish.example.com"]) {
      expectStatus(await post(admin, path, template, { destination_url: bad, reason, confirmation: "confirm" }), "destination-block-invalid-url");
    }
    expectStatus(await post(admin, path, template, { destination_url: X, reason: "curto", confirmation: "confirm" }), "block-invalid-reason");
    expectStatus(await post(admin, path, template, { destination_url: X, reason, confirmation: "confirm", idempotency_key: `dub-${randomUUID()}` }), "block-invalid");
    assert.equal(episodes(), "");
    console.log("PASS UI destinos: confirmação, URL canônica (F3), motivo e chave validados sem gravação");

    // Bloqueio: impacto, autoria, motivo; ativação indisponível e explicada; replay/conflito/duplicata.
    expectStatus(await post(admin, path, template, { destination_url: X, reason: `  Phishing denunciado\n no destino `, confirmation: "confirm" }), "destination-block-applied");
    assert.equal(episodes(), `${X}|2|true`, "Contagem somente de A (P e Q)");
    const blocked = await admin.request(`${path}?status=destination-block-applied`);
    assert.ok(blocked.html.includes("Destino bloqueado por segurança nesta empresa."));
    assert.ok(blocked.html.includes(`data-testid="destination-block-reason">${reason}<`) && blocked.html.includes(">Você<"));
    assert.ok(blocked.html.includes('data-testid="destination-block-affected-at-apply">2<'));
    const now = blocked.html.match(/data-testid="destination-block-affected-now">([^<]*)</)?.[1] ?? "";
    assert.ok(now.includes(code(P)) && now.includes(code(Q)) && !now.includes(code(PB)), "Placas afetadas agora, somente de A");
    assert.ok(blocked.html.includes("o destino vigente desta placa está bloqueado por segurança"));
    assert.throws(() => activationReviewForm(blocked.html, P), /Formulário não encontrado/, "Sem botão Ativar com destino bloqueado");
    expectStatus(await post(admin, path, template, { destination_url: X, reason, confirmation: "confirm" }), "block-replayed");
    expectStatus(await post(admin, path, template, { destination_url: X, reason: "Outro motivo de bloqueio", confirmation: "confirm" }), "block-key-conflict");
    expectStatus(await post(admin, path, template, { destination_url: X, reason, confirmation: "confirm", idempotency_key: newDestinationBlockKey() }), "destination-block-stale");
    assert.equal(episodes().split("\n").length, 1);
    console.log("PASS UI destinos: bloqueio com impacto 2, autoria e motivo; ativação indisponível e explicada; replay/conflito/duplicata");

    // F5 na interface do CLIENTE: somente a mensagem aprovada, sem motivo nem detalhes.
    const clientA = await login(users.a);
    const clientPath = `/app/nfc/${C}`;
    const edit = await clientA.request(clientPath);
    // A revisão do CLIENTE (incremento 3) leva na URL o destino digitado por ele mesmo: comportamento aprovado.
    const reviewResult = await post(clientA, clientPath, formFields(edit.html, 'id="destination_url"'), { destination_url: X });
    assert.equal(reviewResult.response.status, 303);
    const review = new URL(reviewResult.response.headers.get("location"), origin);
    const confirmPage = await clientA.request(review.pathname + review.search);
    const confirmed = await post(clientA, clientPath, formFields(confirmPage.html, 'name="confirmation"'));
    assert.equal(confirmed.response.status, 303);
    assert.equal(new URL(confirmed.response.headers.get("location"), origin).search, "?status=destination-blocked");
    const clientView = await clientA.request(`${clientPath}?status=destination-blocked`);
    assert.ok(clientView.html.includes("Destino indisponível por segurança."));
    assert.ok(!clientView.html.includes("Phishing") && !clientView.html.includes(users.admin.id), "CLIENTE não vê motivo nem autoria");
    assert.ok(!sql(`select destination_url from public.nfc_plate_configurations where plate_id='${C}';`).includes("phish"), "Nada publicado");
    console.log("PASS UI destinos: CLIENTE recebe só 'Destino indisponível por segurança.' e nada é publicado (F5)");

    // UNKNOWN: pendência cifrada de destino reapresenta URL, motivo e chave; reconciliação; manual.
    const key = readPendingCookieKey(pendingSecret);
    const Y = "https://phish.example.com/pagamento";
    const pending = { target: "DESTINATION", operation: "BLOCK", organizationId: orgA, destinationUrl: Y, expectedBlockId: null, idempotencyKey: newDestinationBlockKey(), reason };
    admin.jar.set(pendingBlockCookie, sealPendingBlock(pending, users.admin.id, Date.now(), key));
    const unknownPage = await admin.request(`${path}?status=block-unknown`);
    assert.ok(unknownPage.html.includes('data-testid="destination-block-unknown"'));
    const reconcile = blockForm(unknownPage.html);
    assert.equal(reconcile.get("idempotency_key"), pending.idempotencyKey);
    assert.equal(reconcile.get("destination_url"), Y);
    assert.ok(unknownPage.html.includes(`>${reason}</textarea>`));
    expectStatus(await post(admin, path, reconcile, { reason, confirmation: "confirm" }), "destination-block-applied");
    assert.equal(admin.jar.has(pendingBlockCookie), false, "Resultado definitivo encerra a pendência");
    expectStatus(await post(admin, path, reconcile, { reason, confirmation: "confirm" }), "block-replayed");
    const manual = await admin.request(`${path}?status=block-unknown-manual`);
    assert.ok(manual.html.includes("não puderam ser guardados com segurança"));
    console.log("PASS UI destinos: UNKNOWN cifrado reapresenta URL/motivo/chave e reconcilia sem duplicar; reconciliação manual explicada");

    // Desbloqueio vinculado ao episódio; histórico; isolamento entre empresas.
    const blockedX = openId(orgA, X);
    const bOpen = (sql(`insert into public.nfc_security_blocks(organization_id,target_type,destination_url,affected_plates_at_apply,applied_reason,applied_by,apply_idempotency_key,apply_request_hash)
      values ('${orgB}','DESTINATION','${X}',1,'Bloqueio proprio de B','${users.admin.id}','${newDestinationBlockKey()}',repeat('b',64)) returning id;`)).trim().split("\n")[0];
    const page = await admin.request(path);
    const unblock = unblockForm(page.html, blockedX);
    expectStatus(await post(admin, path, unblock, { reason: "Analise concluida sem risco" }), "block-confirmation-required");
    expectStatus(await post(admin, path, unblock, { reason: "Analise concluida sem risco", confirmation: "confirm", expected_block_id: bOpen }), "destination-block-stale");
    expectStatus(await post(admin, path, unblock, { reason: "Analise concluida sem risco", confirmation: "confirm" }), "destination-block-released");
    expectStatus(await post(admin, path, unblock, { reason: "Analise concluida sem risco", confirmation: "confirm" }), "block-replayed");
    assert.equal(openId(orgB, X), bOpen, "Bloqueio de B intacto");
    const after = await admin.request(path);
    activationReviewForm(after.html, P);
    const history = after.html.match(/data-testid="destination-block-history"[\s\S]*?<\/details>/)?.[0] ?? "";
    assert.ok(history.includes(X) && history.includes("Analise concluida sem risco") && /\((<!-- -->)?2(<!-- -->)? placa\(s\)/.test(history), "Histórico com URL, motivo e contagem");
    assert.equal(sql(`select status from public.nfc_plates where id='${P}';`).trim(), "PREPARED", "Desbloquear não ativa");
    console.log("PASS UI destinos: desbloqueio do episódio exato, B intacto, histórico com contagem, ativação volta a ser oferecida sem ativar");

    // Bloqueio entre revisão e confirmação, pela interface: A revisa, B bloqueia, A confirma a revisão antiga.
    const RV = "https://review.example.com/ui";
    const R = insertPlate(orgA, "PREPARED");
    await configure(R, RV);
    const reviewPage = await admin.request(path);
    const reviewUrl = location(await post(admin, path, activationReviewForm(reviewPage.html, R)));
    const confirmForm = formFields((await admin.request(reviewUrl.pathname + reviewUrl.search)).html, 'name="expected_status"');
    assert.equal(confirmForm.get("plate_id"), R);
    const byB = await blockDestination(users.admin2.client, { organizationId: orgA, destinationUrl: RV, idempotencyKey: newDestinationBlockKey(), reason });
    assert.equal(byB.status, "CONFIRMED");
    expectStatus(await post(admin, path, confirmForm), "activation-blocked");
    assert.equal(sql(`select status||'|'||lifecycle_revision from public.nfc_plates where id='${R}';`).trim(), "PREPARED|0", "Estado preservado");
    assert.equal(sql(`select count(*) from public.nfc_plate_status_transitions where plate_id='${R}';`).trim(), "0", "Nenhuma transição");
    assert.equal(openId(orgA, RV), byB.blockId, "Bloqueio de B vigente");
    console.log("PASS UI destinos: ADMIN A revisa, ADMIN B bloqueia o destino, a confirmação de A é recusada (PT423) sem transição");

    // CLIENTE, anônimo e ADMIN revogado: sem acesso nem mutation.
    const before = episodes();
    for (const [profile, browser, destination] of [["anônimo", session(), "/login"], ["CLIENTE A", clientA, "/app"], ["CLIENTE B", await login(users.b), "/app"]]) {
      const result = await post(browser, path, template, { destination_url: "https://phish.example.com/z", reason, confirmation: "confirm", idempotency_key: newDestinationBlockKey() });
      assert.equal(result.response.status, 303, profile);
      assert.equal(result.response.headers.get("location"), destination, profile);
    }
    const revoked = await login(users.admin2);
    sql(`delete from public.user_global_roles where user_id='${users.admin2.id}' and role='ADMIN_ADSCOM';`);
    try {
      const result = await post(revoked, path, template, { destination_url: "https://phish.example.com/z", reason, confirmation: "confirm", idempotency_key: newDestinationBlockKey() });
      assert.equal(result.response.headers.get("location"), "/app");
    } finally {
      sql(`insert into public.user_global_roles(user_id,role) values ('${users.admin2.id}','ADMIN_ADSCOM');`);
    }
    assert.equal(episodes(), before);
    const clientList = await clientA.request("/app/nfc");
    assert.ok(!clientList.html.includes("Phishing") && !/[Bb]loque/.test(clientList.html), "Lista do CLIENTE sem bloqueios");
    console.log("PASS UI destinos: CLIENTE A/B, anônimo e ADMIN revogado sem acesso nem mutation; motivos fora do /app");
  } finally {
    sql(`begin;
      alter table public.nfc_security_blocks disable trigger nfc_security_blocks_guard;
      delete from public.nfc_security_blocks where organization_id in (${organizations});
      alter table public.nfc_security_blocks enable trigger nfc_security_blocks_guard;
      alter table public.nfc_plate_status_transitions disable trigger nfc_plate_status_transitions_immutable;
      delete from public.nfc_plate_status_transitions where organization_id in (${organizations});
      alter table public.nfc_plate_status_transitions enable trigger nfc_plate_status_transitions_immutable;
      alter table public.nfc_plate_configurations disable trigger nfc_plate_configurations_immutable;
      update public.nfc_plates set current_configuration_id = null, configuration_revision = 0 where organization_id in (${organizations});
      delete from public.nfc_plate_configurations where organization_id in (${organizations});
      alter table public.nfc_plate_configurations enable trigger nfc_plate_configurations_immutable;
      delete from public.nfc_plates where organization_id in (${organizations});
      commit;`);
    assert.equal(sql(`select count(*) from public.nfc_security_blocks where organization_id in (${organizations});`).trim(), "0");
    console.log("Fixtures de bloqueios de destino (UI) removidas do banco local.");
  }
}
