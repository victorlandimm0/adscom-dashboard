// Somente fixtures do harness local; nenhuma URL/credencial remota é aceita aqui.
// Bloqueio/desbloqueio em /admin/empresas/[id]: formulário único com confirmação, via HTML SSR e POSTs reais.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { configurePlateDirect, newIdempotencyKey } from "../src/lib/nfc/plate-configuration.ts";
import { newBlockKey } from "../src/lib/nfc/plate-blocks.ts";
import { pendingBlockCookie, readPendingCookieKey, sealPendingBlock } from "../src/lib/nfc/pending-block-cookie.ts";

const origin = "http://127.0.0.1:3106";
const reason = "Uso indevido detectado na placa";

export async function testAdminNfcPlateBlocksUi({ users, orgA, orgB, sql, session, login, formFields, pendingSecret }) {
  const organizations = `'${orgA}','${orgB}'`;
  const path = `/admin/empresas/${orgA}`;
  const insertPlate = (organizationId, status) => sql(`insert into public.nfc_plates(organization_id,public_code,status,created_by)
    values ('${organizationId}','${randomBytes(16).toString("base64url")}','${status}','${users.admin.id}') returning id;`).trim().split("\n")[0];
  const configure = async (plateId) => {
    const result = await configurePlateDirect(users.admin.client, { plateId, baseRevision: 0, idempotencyKey: newIdempotencyKey(), destinationUrl: `https://ui-block.example.com/${plateId}` });
    assert.equal(result.status, "CONFIRMED");
  };
  const state = (id) => sql(`select status||'|'||lifecycle_revision from public.nfc_plates where id='${id}';`).trim();
  const episodes = () => sql(`select plate_id||'|'||applied_reason||'|'||(released_at is null)||'|'||coalesce(released_reason,'')
    from public.nfc_security_blocks where organization_id in (${organizations}) order by applied_at, id;`).trim();
  const openBlockId = (id) => sql(`select id from public.nfc_security_blocks where plate_id='${id}' and released_at is null;`).trim();
  const post = (browser, template, values = {}) => {
    const form = new FormData();
    for (const [key, value] of template) form.set(key, value);
    for (const [key, value] of Object.entries(values)) form.set(key, value);
    return browser.request(path, form);
  };
  const location = (result) => {
    assert.equal(result.response.status, 303, "Server Action deve redirecionar");
    const value = result.response.headers.get("location");
    assert.ok(!/indevido|Motivo|motivo/.test(decodeURIComponent(value)), "Motivo nunca vai para a URL");
    return new URL(value, origin);
  };
  const expectStatus = (result, status) => {
    const url = location(result);
    assert.equal(url.pathname, path);
    assert.equal(url.search, `?status=${status}`);
  };
  // formFields coleta todo <input>; como no navegador, a caixa de confirmação só vai marcada.
  const unchecked = (fields) => { fields.delete("confirmation"); return fields; };
  const blockForm = (html, plateId) => unchecked(formFields(html, `value="${plateId}"/><input type="hidden" name="idempotency_key" value="blk-`));
  const unblockForm = (html, plateId) => unchecked(formFields(html, `value="${plateId}"/><input type="hidden" name="idempotency_key" value="ubk-`));
  const activationReviewForm = (html, plateId) => formFields(html, `name="plate_id" value="${plateId}"/><button`);

  try {
    const B1 = insertPlate(orgA, "PREPARED"), B2 = insertPlate(orgA, "ACTIVE"), B3 = insertPlate(orgA, "PREPARED"), BB = insertPlate(orgB, "PREPARED");
    for (const id of [B1, B2, B3, BB]) await configure(id);
    const admin = await login(users.admin);
    const initial = await admin.request(path);
    assert.equal(initial.response.status, 200);
    assert.ok(initial.html.includes("Sem bloqueio") && initial.html.includes(">Bloquear placa<"));
    activationReviewForm(initial.html, B1);
    console.log("PASS UI bloqueios: placas sem bloqueio exibem estado de segurança separado e formulário de bloqueio");

    // Validação: confirmação e motivo obrigatórios; nada é gravado.
    const template = blockForm(initial.html, B1);
    expectStatus(await post(admin, template, { reason }), "block-confirmation-required");
    for (const bad of ["curto", "Motivo com \u0007 sino", "          "]) {
      expectStatus(await post(admin, template, { reason: bad, confirmation: "confirm" }), "block-invalid-reason");
    }
    expectStatus(await post(admin, template, { reason, confirmation: "confirm", idempotency_key: `ubk-${randomUUID()}` }), "block-invalid");
    assert.equal(episodes(), "");
    console.log("PASS UI bloqueios: confirmação e motivo (10–500, sem controles) obrigatórios, sem gravação");

    // Bloqueio com motivo normalizado; estado preservado; ativação indisponível e explicada.
    expectStatus(await post(admin, template, { reason: `  Uso indevido\n detectado   na placa `, confirmation: "confirm" }), "block-applied");
    assert.equal(episodes(), `${B1}|${reason}|true|`);
    assert.equal(state(B1), "PREPARED|0");
    const blocked = await admin.request(`${path}?status=block-applied`);
    assert.ok(blocked.html.includes("Placa bloqueada por segurança. O estado operacional não foi alterado."));
    assert.ok(blocked.html.includes(">Bloqueada<") && blocked.html.includes('data-testid="block-details"') && blocked.html.includes(">Você<"));
    assert.ok(blocked.html.includes(`data-testid="block-reason">${reason}<`));
    assert.ok(blocked.html.includes('data-testid="activation-blocked-note"'));
    assert.throws(() => activationReviewForm(blocked.html, B1), /Formulário não encontrado/, "Placa bloqueada sem botão de ativação");
    expectStatus(await post(admin, template, { reason, confirmation: "confirm" }), "block-replayed");
    expectStatus(await post(admin, template, { reason: "Outro motivo de bloqueio", confirmation: "confirm" }), "block-key-conflict");
    expectStatus(await post(admin, template, { reason, confirmation: "confirm", idempotency_key: newBlockKey() }), "block-stale");
    assert.equal(episodes().split("\n").length, 1);
    console.log("PASS UI bloqueios: bloqueio aplicado com motivo normalizado, estado preservado, ativação indisponível e explicada; replay/conflito/duplicata");

    // Ativação forjada de placa bloqueada: recusada pelo banco (PT423).
    const review = location(await post(admin, activationReviewForm(blocked.html, B3)));
    const confirm = formFields((await admin.request(review.pathname + review.search)).html, 'name="expected_status"');
    expectStatus(await post(admin, confirm, { plate_id: B1, idempotency_key: `act-${randomUUID()}` }), "activation-blocked");
    assert.equal(state(B1), "PREPARED|0");
    console.log("PASS UI bloqueios: confirmação de ativação forjada para placa bloqueada recusada (activation-blocked)");

    // Desbloqueio exige o episódio exato; não ativa; ativação volta a ser oferecida.
    const unblockTemplate = unblockForm(blocked.html, B1);
    assert.equal(unblockTemplate.get("expected_block_id"), openBlockId(B1));
    expectStatus(await post(admin, unblockTemplate, { reason: "Bloqueio revisado pela equipe" }), "block-confirmation-required");
    expectStatus(await post(admin, unblockTemplate, { reason: "Bloqueio revisado pela equipe", confirmation: "confirm", expected_block_id: randomUUID() }), "block-stale");
    expectStatus(await post(admin, unblockTemplate, { reason: "Bloqueio revisado pela equipe", confirmation: "confirm", expected_block_id: "x" }), "block-invalid");
    expectStatus(await post(admin, unblockTemplate, { reason: "Bloqueio revisado pela equipe", confirmation: "confirm" }), "block-released");
    expectStatus(await post(admin, unblockTemplate, { reason: "Bloqueio revisado pela equipe", confirmation: "confirm" }), "block-replayed");
    assert.equal(episodes(), `${B1}|${reason}|false|Bloqueio revisado pela equipe`);
    assert.equal(state(B1), "PREPARED|0");
    const reopened = await admin.request(path);
    activationReviewForm(reopened.html, B1);
    console.log("PASS UI bloqueios: desbloqueio do episódio exato, sem ativação; botão de ativação volta a ser oferecido");

    // Placa ACTIVE: bloquear não muda o estado.
    expectStatus(await post(admin, blockForm(reopened.html, B2), { reason: "Copia nao autorizada detectada", confirmation: "confirm" }), "block-applied");
    assert.equal(state(B2), "ACTIVE|0");

    // UNKNOWN: pendência CIFRADA (AES-256-GCM) reapresenta a MESMA chave e o MESMO motivo; nada na URL.
    const cookieKey = readPendingCookieKey(pendingSecret);
    assert.ok(cookieKey, "Harness fornece chave local válida");
    const seal = (pending, userId = users.admin.id, issuedAt = Date.now(), key = cookieKey) => sealPendingBlock(pending, userId, issuedAt, key);
    const pendingFor = (plateId, why = reason, organizationId = orgA) => ({ operation: "BLOCK", organizationId, plateId, expectedBlockId: null, idempotencyKey: newBlockKey(), reason: why });
    const pendingReason = "Bloqueio preventivo por denúncia recebida";
    const original = pendingFor(B3, pendingReason);
    admin.jar.set(pendingBlockCookie, seal(original));
    assert.ok(!admin.jar.get(pendingBlockCookie).includes("preventivo"), "Motivo não legível no cookie");
    const unknownPage = await admin.request(`${path}?status=block-unknown`);
    assert.ok(unknownPage.html.includes('data-testid="block-unknown"') && unknownPage.html.includes("Confirmar novamente"));
    assert.ok(unknownPage.html.includes(`>${pendingReason}</textarea>`), "Motivo original preservado no formulário");
    assert.ok(admin.jar.has(pendingBlockCookie), "Pendência válida do próprio ADMIN é mantida até o resultado");
    const reconcile = blockForm(unknownPage.html, B3);
    assert.equal(reconcile.get("idempotency_key"), original.idempotencyKey, "Mesma chave na reconciliação");
    expectStatus(await post(admin, reconcile, { reason: pendingReason, confirmation: "confirm" }), "block-applied");
    assert.equal(admin.jar.has(pendingBlockCookie), false, "Resultado definitivo encerra a pendência");
    expectStatus(await post(admin, reconcile, { reason: pendingReason, confirmation: "confirm" }), "block-replayed");
    assert.equal(episodes().split("\n").filter(line => line.startsWith(B3)).length, 1, "Reconciliação idempotente sem duplicação");
    console.log("PASS UI bloqueios: UNKNOWN cifrado reapresenta mesma chave e motivo; resultado definitivo limpa; replay sem duplicar; nada na URL");

    // Cookies inutilizáveis: não são oferecidos e o proxy os apaga.
    const sealedValid = seal(pendingFor(B1));
    const raw = Buffer.from(sealedValid.slice(3), "base64url");
    raw[raw.length - 1] ^= 0x01;
    for (const [label, value] of [
      ["adulterado", `v1.${raw.toString("base64url")}`],
      ["texto puro antigo", Buffer.from(JSON.stringify(pendingFor(B1))).toString("base64url")],
      ["outra chave", seal(pendingFor(B1), users.admin.id, Date.now(), readPendingCookieKey(randomBytes(32).toString("base64url")))],
      ["outro ADMIN", seal(pendingFor(B1), users.admin2.id)],
      ["expirado", seal(pendingFor(B1), users.admin.id, Date.now() - 901_000)],
      ["emitido no futuro", seal(pendingFor(B1), users.admin.id, Date.now() + 120_000)],
    ]) {
      admin.jar.set(pendingBlockCookie, value);
      const page = await admin.request(path);
      assert.equal(page.response.status, 200, label);
      assert.ok(!page.html.includes('data-testid="block-unknown"'), `Não oferecida: ${label}`);
      assert.equal(admin.jar.has(pendingBlockCookie), false, `Apagada pelo proxy: ${label}`);
    }
    // Pendência válida de outra empresa: não aparece nesta página.
    admin.jar.set(pendingBlockCookie, seal(pendingFor(BB, reason, orgB)));
    assert.ok(!(await admin.request(path)).html.includes('data-testid="block-unknown"'));
    // Descarte explícito.
    admin.jar.set(pendingBlockCookie, seal(pendingFor(B1)));
    const withPending = await admin.request(path);
    const discard = formFields(withPending.html, ">Descartar pendência</button>");
    const discarded = await admin.request(path, discard);
    assert.equal(discarded.response.status, 303);
    assert.equal(admin.jar.has(pendingBlockCookie), false);
    // ADMIN revogado: a pendência dele é apagada na próxima requisição a /admin.
    const revokedAdmin = await login(users.admin2);
    revokedAdmin.jar.set(pendingBlockCookie, seal(pendingFor(B1), users.admin2.id));
    sql(`delete from public.user_global_roles where user_id='${users.admin2.id}' and role='ADMIN_ADSCOM';`);
    try {
      const page = await revokedAdmin.request(path);
      assert.ok([303, 307].includes(page.response.status));
      assert.equal(revokedAdmin.jar.has(pendingBlockCookie), false, "Pendência de ADMIN revogado apagada");
    } finally {
      sql(`insert into public.user_global_roles(user_id,role) values ('${users.admin2.id}','ADMIN_ADSCOM');`);
    }
    // Logout apaga a pendência.
    const leaving = await login(users.admin);
    leaving.jar.set(pendingBlockCookie, seal(pendingFor(B1)));
    const appPage = await leaving.request("/app");
    const loggedOut = await leaving.request("/app", formFields(appPage.html, ">Sair</button>"));
    assert.equal(loggedOut.response.status, 303);
    assert.equal(loggedOut.response.headers.get("location"), "/login");
    assert.ok(loggedOut.response.headers.getSetCookie().some(header => header.startsWith(`${pendingBlockCookie}=;`) && /Path=\/admin/i.test(header) && /Max-Age=0/i.test(header)),
      "Exclusão com Path=/admin");
    assert.equal(leaving.jar.has(pendingBlockCookie), false, "Logout apaga a pendência");
    console.log("PASS UI bloqueios: pendência adulterada, de outra chave/ADMIN, expirada, futura, descartada, de ADMIN revogado e após logout é apagada");

    // Placa de outra empresa pelo formulário da empresa A: indisponível.
    expectStatus(await post(admin, template, { plate_id: BB, reason, confirmation: "confirm", idempotency_key: newBlockKey() }), "unavailable");
    assert.equal(openBlockId(BB), "");

    // CLIENTE, anônimo e ADMIN revogado: sem acesso nem mutation; interface do CLIENTE inalterada.
    const before = episodes();
    const clientA = await login(users.a);
    const adminPage = await clientA.request(path);
    assert.ok([303, 307].includes(adminPage.response.status));
    for (const [profile, browser, destination] of [["anônimo", session(), "/login"], ["CLIENTE A", clientA, "/app"], ["CLIENTE B", await login(users.b), "/app"]]) {
      for (const form of [template, unblockForm((await admin.request(path)).html, B2), discard]) {
        const result = await post(browser, form, { reason, confirmation: "confirm", idempotency_key: newBlockKey() });
        assert.equal(result.response.status, 303, profile);
        assert.equal(result.response.headers.get("location"), destination, profile);
      }
    }
    const revoked = await login(users.admin2);
    sql(`delete from public.user_global_roles where user_id='${users.admin2.id}' and role='ADMIN_ADSCOM';`);
    try {
      const result = await post(revoked, template, { reason, confirmation: "confirm", idempotency_key: newBlockKey() });
      assert.equal(result.response.headers.get("location"), "/app");
    } finally {
      sql(`insert into public.user_global_roles(user_id,role) values ('${users.admin2.id}','ADMIN_ADSCOM');`);
    }
    assert.equal(episodes(), before);
    for (const url of ["/app/nfc", `/app/nfc/${B2}`]) {
      const page = await clientA.request(url);
      assert.equal(page.response.status, 200);
      assert.ok(!/[Bb]loque/.test(page.html) && !page.html.includes("Copia nao autorizada"), `Interface do CLIENTE sem bloqueios: ${url}`);
    }
    console.log("PASS UI bloqueios: CLIENTE A/B, anônimo e ADMIN revogado sem acesso nem mutation; interface do CLIENTE inalterada");
  } finally {
    // A/B são fixtures do harness; gatilhos desligados só nesta transação local.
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
    assert.equal(sql(`select count(*) from public.nfc_plates where organization_id in (${organizations});`).trim(), "0");
    assert.equal(episodes(), "");
    console.log("Fixtures de bloqueios (UI) removidas do banco local.");
  }
}
