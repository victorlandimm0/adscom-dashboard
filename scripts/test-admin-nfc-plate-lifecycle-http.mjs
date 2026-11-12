// Somente fixtures do harness local; nenhuma URL/credencial remota é aceita aqui.
// Ativação/reativação em /admin/empresas/[id]: revisar -> confirmar via HTML SSR e POSTs reais.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { configurePlateDirect, newIdempotencyKey } from "../src/lib/nfc/plate-configuration.ts";

const origin = "http://127.0.0.1:3106";

export async function testAdminNfcPlateLifecycleUi({ users, orgA, orgB, sql, session, login, formFields }) {
  const organizations = `'${orgA}','${orgB}'`;
  const path = `/admin/empresas/${orgA}`;
  const insertPlate = (organizationId, status) => sql(`insert into public.nfc_plates(organization_id,public_code,status,created_by)
    values ('${organizationId}','${randomBytes(16).toString("base64url")}','${status}','${users.admin.id}') returning id;`).trim().split("\n")[0];
  const configure = async (plateId, baseRevision, destinationUrl) => {
    const result = await configurePlateDirect(users.admin.client, { plateId, baseRevision, idempotencyKey: newIdempotencyKey(), destinationUrl });
    assert.equal(result.status, "CONFIRMED", JSON.stringify(result));
  };
  const state = (id) => sql(`select status||'|'||lifecycle_revision||'|'||configuration_revision from public.nfc_plates where id='${id}';`).trim();
  const transitions = () => sql(`select plate_id||'|'||lifecycle_revision||'|'||from_status||'|'||to_status||'|'||configuration_revision||'|'||created_by
    from public.nfc_plate_status_transitions where organization_id in (${organizations}) order by created_at, plate_id;`).trim();
  const post = (browser, url, template, values = {}) => {
    const form = new FormData();
    for (const [key, value] of template) form.set(key, value);
    for (const [key, value] of Object.entries(values)) form.set(key, value);
    return browser.request(url, form);
  };
  const location = (result) => {
    assert.equal(result.response.status, 303, "Server Action deve redirecionar");
    return new URL(result.response.headers.get("location"), origin);
  };
  const expectStatus = (result, status) => {
    const url = location(result);
    assert.equal(url.pathname, path);
    assert.equal(url.search, `?status=${status}`);
  };
  const reviewForm = (html, plateId) => formFields(html, `name="plate_id" value="${plateId}"/><button`);
  const confirmForm = (html) => formFields(html, 'name="expected_status"');
  const review = async (browser, plateId) => {
    const before = transitions(), stateBefore = state(plateId);
    const url = location(await post(browser, path, reviewForm((await browser.request(path)).html, plateId)));
    assert.equal(url.pathname, path);
    assert.equal(url.searchParams.get("activate"), plateId);
    assert.match(url.searchParams.get("key"), /^act-[0-9a-f-]{36}$/);
    assert.equal(url.hash, "#activation-review");
    assert.equal(transitions(), before, "Revisar não pode ativar");
    assert.equal(state(plateId), stateBefore);
    const page = await browser.request(url.pathname + url.search);
    assert.equal(page.response.status, 200);
    assert.ok(page.html.includes('data-testid="activation-review"'));
    // 08C: texto atualizado (endereco publico e bloqueios de destino existem e sao verificados na confirmacao).
    const reviewText = page.html.replaceAll("<!-- -->", "");
    assert.ok(reviewText.includes("O endereço público da placa passa a levar ao destino direto ou ao Menu Digital publicado.")
      && reviewText.includes("Na confirmação são verificados o bloqueio de segurança da placa e os bloqueios de destino")
      && !reviewText.includes("bloqueio de destinos ainda não existe") && !reviewText.includes("ainda não está disponível"), "texto da revisao atualizado");
    return { url, page, form: confirmForm(page.html) };
  };

  try {
    const P = insertPlate(orgA, "PREPARED"), PN = insertPlate(orgA, "PREPARED"), PI = insertPlate(orgA, "INACTIVE");
    const P2 = insertPlate(orgA, "PREPARED"), PB = insertPlate(orgB, "PREPARED");
    await configure(P, 0, "https://shop.example.com/ativar?ref=nfc&x=1");
    await configure(PI, 0, "https://shop.example.com/reativar");
    await configure(P2, 0, "https://shop.example.com/p2");
    await configure(PB, 0, "https://b.example.org/");

    const admin = await login(users.admin);
    const list = await admin.request(path);
    assert.equal(list.response.status, 200);
    assert.ok(list.html.includes(">Ativar placa<") && list.html.includes(">Reativar placa<"));
    assert.ok(list.html.includes('data-testid="activation-missing-configuration"'));
    assert.ok(list.html.includes("https://shop.example.com/ativar?ref=nfc&amp;x=1 (revisão <!-- -->1<!-- -->)") || list.html.includes("ativar?ref=nfc&amp;x=1 (revisão 1)"));
    assert.ok(!/redirecionad|encaminhad/i.test(list.html), "Sem promessa de redirecionamento público");
    console.log("PASS UI ativação: ações por estado, destino e revisão vigentes, aviso de configuração ausente");

    // Revisar não ativa; confirmação explícita obrigatória; campos adulterados recusados.
    const first = await review(admin, P);
    assert.ok(first.page.html.includes('data-testid="activation-destination"'));
    assert.ok(first.page.html.includes("Preparada<!-- --> → Ativa") || first.page.html.includes("Preparada → Ativa"));
    const unconfirmed = new FormData();
    for (const [key, value] of first.form) if (key !== "confirmation") unconfirmed.set(key, value);
    expectStatus(await admin.request(path, unconfirmed), "activation-confirmation-required");
    expectStatus(await post(admin, path, first.form, { expected_status: "ACTIVE" }), "activation-invalid");
    expectStatus(await post(admin, path, first.form, { base_configuration_revision: "-1" }), "activation-invalid");
    expectStatus(await post(admin, path, first.form, { plate_id: "invalid" }), "activation-invalid");
    assert.equal(state(P), "PREPARED|0|1");
    assert.equal(transitions(), "");
    console.log("PASS UI ativação: revisão não altera estado; confirmação explícita e campos adulterados recusados");

    expectStatus(await post(admin, path, first.form), "plate-activated");
    assert.equal(state(P), "ACTIVE|1|1");
    assert.equal(transitions(), `${P}|1|PREPARED|ACTIVE|1|${users.admin.id}`);
    const activated = await admin.request(`${path}?status=plate-activated`);
    assert.ok(activated.html.includes("Placa ativada."));
    assert.ok(!activated.html.includes(`name="plate_id" value="${P}"/><button`), "Placa ativa não oferece nova ativação");
    expectStatus(await post(admin, path, first.form), "activation-replayed");
    expectStatus(await post(admin, path, first.form, { expected_status: "INACTIVE" }), "activation-key-conflict");
    expectStatus(await post(admin, path, first.form, { idempotency_key: `act-${randomUUID()}` }), "activation-stale");
    assert.equal(transitions().split("\n").length, 1);
    console.log("PASS UI ativação: ativação confirmada; replay, conflito de chave e duplicata sem nova transição");

    // Configuração alterada entre revisão e confirmação: conflito e revisão bloqueada; depois reativação.
    const stale = await review(admin, PI);
    assert.ok(stale.page.html.includes("Confirmar reativação"));
    await configure(PI, 1, "https://shop.example.com/reativar-v2");
    expectStatus(await post(admin, path, stale.form), "activation-stale");
    const staleView = await admin.request(stale.url.pathname + stale.url.search);
    assert.ok(staleView.html.includes('data-testid="activation-stale-review"'));
    assert.ok(!staleView.html.includes('name="expected_status"'), "Revisão desatualizada não oferece confirmação");
    const fresh = await review(admin, PI);
    assert.equal(fresh.form.get("base_configuration_revision"), "2");
    expectStatus(await post(admin, path, fresh.form), "plate-reactivated");
    assert.equal(state(PI), "ACTIVE|1|2");
    console.log("PASS UI ativação: conflito de revisão de configuração bloqueado; reativação INACTIVE -> ACTIVE");

    // Sem configuração: revisão recusada e confirmação forjada recusada pelo banco (PT422).
    expectStatus(await post(admin, path, reviewForm(list.html, P2), { plate_id: PN }), "activation-precondition");
    expectStatus(await post(admin, path, first.form, { plate_id: PN, base_configuration_revision: "0", idempotency_key: `act-${randomUUID()}` }), "activation-precondition");
    assert.equal(state(PN), "PREPARED|0|0");
    // Placa de outra empresa pelo formulário da empresa A: indisponível.
    expectStatus(await post(admin, path, first.form, { plate_id: PB, idempotency_key: `act-${randomUUID()}` }), "unavailable");
    expectStatus(await post(admin, path, reviewForm(list.html, P2), { plate_id: PB }), "unavailable");
    assert.equal(state(PB), "PREPARED|0|1");
    console.log("PASS UI ativação: sem configuração PT422; placa de outra empresa indisponível");

    // UNKNOWN: a tela volta à mesma revisão; reconfirmar reaproveita a chave.
    const pending = await review(admin, P2);
    const unknownPage = await admin.request(`${pending.url.pathname}${pending.url.search}&result=unknown`);
    assert.ok(unknownPage.html.includes('data-testid="activation-unknown"'));
    assert.ok(unknownPage.html.includes("Confirmar novamente"));
    const reconfirm = confirmForm(unknownPage.html);
    assert.equal(reconfirm.get("idempotency_key"), pending.form.get("idempotency_key"), "UNKNOWN mantém a mesma chave");
    expectStatus(await post(admin, path, reconfirm), "plate-activated");
    expectStatus(await post(admin, path, reconfirm), "activation-replayed");
    assert.equal(transitions().split("\n").length, 3);
    console.log("PASS UI ativação: tela UNKNOWN reconfirma só por ação explícita com a mesma chave, sem duplicar");

    // CLIENTE, anônimo e ADMIN revogado: sem botões e sem mutation.
    const extra = insertPlate(orgA, "PREPARED");
    await configure(extra, 0, "https://shop.example.com/extra");
    const template = (await review(admin, extra)).form;
    const before = transitions();
    const clientA = await login(users.a);
    const adminPage = await clientA.request(path);
    assert.ok([303, 307].includes(adminPage.response.status));
    assert.equal(new URL(adminPage.response.headers.get("location"), origin).pathname, "/app");
    for (const [profile, browser, destination] of [["anônimo", session(), "/login"], ["CLIENTE A", clientA, "/app"], ["CLIENTE B", await login(users.b), "/app"]]) {
      for (const form of [template, reviewForm(list.html, P2)]) {
        const result = await post(browser, path, form);
        assert.equal(result.response.status, 303, profile);
        assert.equal(result.response.headers.get("location"), destination, profile);
      }
    }
    const revoked = await login(users.admin2);
    sql(`delete from public.user_global_roles where user_id='${users.admin2.id}' and role='ADMIN_ADSCOM';`);
    try {
      const result = await post(revoked, path, template);
      assert.equal(result.response.headers.get("location"), "/app");
    } finally {
      sql(`insert into public.user_global_roles(user_id,role) values ('${users.admin2.id}','ADMIN_ADSCOM');`);
    }
    assert.equal(transitions(), before);
    assert.equal(state(extra), "PREPARED|0|1");
    const clientList = await clientA.request("/app/nfc");
    assert.ok(!clientList.html.includes("Ativar placa") && !clientList.html.includes("Reativar placa"));
    // Integração com o incremento 3: a placa ativada passa a ser configurável pelo CLIENTE.
    const clientDetail = await clientA.request(`/app/nfc/${P}`);
    assert.ok(clientDetail.html.includes('id="destination_url"'));
    assert.ok(!clientDetail.html.includes("Ativar placa"));
    console.log("PASS UI ativação: CLIENTE A/B, anônimo e ADMIN revogado sem botões nem mutation; CLIENTE configura placa ativada");
  } finally {
    // A/B são fixtures do harness; gatilhos de imutabilidade desligados só nesta transação local.
    sql(`begin;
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
    assert.equal(transitions(), "");
    console.log("Fixtures de ativação (UI) removidas do banco local.");
  }
}
