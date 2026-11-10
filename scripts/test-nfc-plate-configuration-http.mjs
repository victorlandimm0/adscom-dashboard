// Somente fixtures do harness local; nenhuma URL/credencial remota é aceita aqui.
// Exercita a interface editar -> revisar -> confirmar via HTML SSR e POSTs reais de Server Actions.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";

const origin = "http://127.0.0.1:3106";

export async function testNfcPlateConfigurationUi({ users, orgA, orgB, sql, session, login, formFields, choose }) {
  const organizations = `'${orgA}','${orgB}'`;
  const insertPlate = (organizationId, status) => sql(`insert into public.nfc_plates(organization_id,public_code,status,created_by)
    values ('${organizationId}','${randomBytes(16).toString("base64url")}','${status}','${users.admin.id}') returning id;`).trim().split("\n")[0];
  const plateRow = (id) => sql(`select status||'|'||configuration_revision||'|'||coalesce(current_configuration_id::text,'') from public.nfc_plates where id='${id}';`).trim();
  const configurations = () => sql(`select plate_id||'|'||revision||'|'||destination_url from public.nfc_plate_configurations where organization_id in (${organizations}) order by plate_id,revision;`).trim();
  const post = (browser, path, template, values = {}) => {
    const form = new FormData();
    for (const [key, value] of template) form.set(key, value);
    for (const [key, value] of Object.entries(values)) form.set(key, value);
    return browser.request(path, form);
  };
  const location = (result) => {
    assert.equal(result.response.status, 303, "Server Action deve redirecionar");
    return new URL(result.response.headers.get("location"), origin);
  };
  const expectStatus = (result, path, status) => {
    const url = location(result);
    assert.equal(url.pathname, path);
    assert.equal(url.search, `?status=${status}`);
  };
  const editForm = (html) => formFields(html, 'id="destination_url"');
  const publishForm = (html) => formFields(html, 'name="confirmation"');
  // Revisar: deve levar à pré-visualização SEM publicar.
  const review = async (browser, path, destination) => {
    const before = configurations();
    const url = location(await post(browser, path, editForm((await browser.request(path)).html), { destination_url: destination }));
    assert.equal(url.pathname, path);
    assert.equal(url.searchParams.get("step"), "review");
    assert.equal(url.searchParams.get("destination"), destination);
    assert.match(url.searchParams.get("key"), /^cfg-[0-9a-f-]{36}$/);
    assert.equal(configurations(), before, "Revisar não pode publicar");
    const page = await browser.request(url.pathname + url.search);
    assert.equal(page.response.status, 200);
    assert.ok(page.html.includes('data-testid="review-destination"'));
    return { url, page, form: publishForm(page.html) };
  };

  let plates;
  try {
    plates = { preparedA: insertPlate(orgA, "PREPARED"), activeA: insertPlate(orgA, "ACTIVE"), activeB: insertPlate(orgB, "ACTIVE") };
    const codes = Object.fromEntries(Object.entries(plates).map(([name, id]) => [name, sql(`select public_code from public.nfc_plates where id='${id}';`).trim()]));
    const pathOf = (id) => `/app/nfc/${id}`;

    // ADMIN_ADSCOM: placa PREPARED configurável, sem ativação.
    const admin = await login(users.admin);
    await choose(admin, orgA);
    const preparedPath = pathOf(plates.preparedA);
    const initial = await admin.request(preparedPath);
    assert.equal(initial.response.status, 200);
    assert.ok(initial.html.includes('data-testid="current-destination-empty"'));
    assert.ok(initial.html.includes('data-testid="not-active-note"'));
    assert.ok(!initial.html.includes(`/${codes.preparedA}`), "Nenhuma URL pública pode ser exibida");

    for (const bad of ["http://shop.example.com/a", "https://Shop.example.com/", "https://shop.example.com", "javascript:alert(1)", `"><b>x</b>`]) {
      const url = location(await post(admin, preparedPath, editForm(initial.html), { destination_url: bad }));
      assert.equal(url.pathname, preparedPath);
      assert.equal(url.searchParams.get("status"), "invalid-destination");
      assert.equal(url.searchParams.get("destination"), bad);
      // O texto recusado volta ao campo (escapado) para correção, sem publicar.
      const retry = await admin.request(url.pathname + url.search);
      assert.equal(editForm(retry.html).get("destination_url"), bad);
      assert.ok(!retry.html.includes("<b>x</b>"));
    }
    assert.equal(configurations(), "");
    console.log("PASS UI configuração: estado vazio, destino inválido recusado sem publicar, nenhuma URL pública");

    const destination1 = "https://shop.example.com/a?ref=nfc&x=1";
    const first = await review(admin, preparedPath, destination1);
    assert.ok(first.page.html.includes("Confirmar publicação"));
    // Sem a confirmação explícita, nada é publicado.
    const unconfirmed = new FormData();
    for (const [key, value] of first.form) if (key !== "confirmation") unconfirmed.set(key, value);
    expectStatus(await admin.request(preparedPath, unconfirmed), preparedPath, "confirmation-required");
    expectStatus(await post(admin, preparedPath, first.form, { confirmation: "yes" }), preparedPath, "confirmation-required");
    assert.equal(configurations(), "");
    console.log("PASS UI configuração: pré-visualização não publica e confirmação explícita é obrigatória");

    expectStatus(await post(admin, preparedPath, first.form), preparedPath, "published");
    assert.equal(plateRow(plates.preparedA).split("|").slice(0, 2).join("|"), "PREPARED|1", "Publicar não ativa a placa");
    assert.equal(configurations(), `${plates.preparedA}|1|${destination1}`);
    const published = await admin.request(`${preparedPath}?status=published`);
    assert.ok(published.html.includes("Destino publicado."));
    assert.ok(published.html.includes(destination1.replace("&", "&amp;")));
    assert.ok(!published.html.includes(`/${codes.preparedA}`));
    // Reenvio da mesma confirmação (duplo clique, voltar do navegador): replay, sem duplicar.
    expectStatus(await post(admin, preparedPath, first.form), preparedPath, "replayed");
    assert.equal(configurations(), `${plates.preparedA}|1|${destination1}`);
    // Mesma chave com outro destino (adulterado): conflito de idempotência.
    expectStatus(await post(admin, preparedPath, first.form, { destination_url: "https://other.example.com/" }), preparedPath, "idempotency-conflict");
    assert.equal(configurations(), `${plates.preparedA}|1|${destination1}`);
    const list = await admin.request("/app/nfc");
    assert.ok(list.html.includes(`href="${preparedPath}"`));
    assert.ok(list.html.includes(destination1.replace("&", "&amp;")));
    console.log("PASS UI configuração: ADMIN publica em PREPARED sem ativar; replay e conflito de idempotência sem duplicar");

    // Conflito de revisão: outra publicação acontece entre a revisão e a confirmação.
    const stale = await review(admin, preparedPath, "https://shop.example.com/stale");
    const winner = await review(admin, preparedPath, "https://shop.example.com/winner");
    expectStatus(await post(admin, preparedPath, winner.form), preparedPath, "published");
    expectStatus(await post(admin, preparedPath, stale.form), preparedPath, "revision-conflict");
    assert.equal(configurations(), `${plates.preparedA}|1|${destination1}\n${plates.preparedA}|2|https://shop.example.com/winner`);
    const staleView = await admin.request(stale.url.pathname + stale.url.search);
    assert.ok(!staleView.html.includes('name="confirmation"'), "Revisão desatualizada não oferece confirmação");
    assert.ok(staleView.html.includes("A configuração mudou desde esta revisão."));
    console.log("PASS UI configuração: conflito de revisão abortado sem sobrescrever e revisão desatualizada bloqueada");

    // Resultado UNKNOWN: a tela volta à mesma revisão; reconfirmar reaproveita a chave.
    const uncertain = await review(admin, preparedPath, "https://shop.example.com/uncertain");
    expectStatus(await post(admin, preparedPath, uncertain.form), preparedPath, "published");
    const unknownSearch = `${uncertain.url.search}&result=unknown`;
    const unknownPage = await admin.request(preparedPath + unknownSearch);
    assert.ok(!unknownPage.html.includes('data-testid="unknown-result"'), "Revisão já aplicada não é reapresentada");
    const pending = await review(admin, preparedPath, "https://shop.example.com/pending");
    const pendingUnknown = await admin.request(`${pending.url.pathname}${pending.url.search}&result=unknown`);
    assert.ok(pendingUnknown.html.includes('data-testid="unknown-result"'));
    assert.ok(pendingUnknown.html.includes("Confirmar novamente"));
    const reconfirm = publishForm(pendingUnknown.html);
    assert.equal(reconfirm.get("idempotency_key"), pending.form.get("idempotency_key"), "UNKNOWN mantém a mesma chave");
    expectStatus(await post(admin, preparedPath, reconfirm), preparedPath, "published");
    expectStatus(await post(admin, preparedPath, reconfirm), preparedPath, "replayed");
    assert.equal(configurations().split("\n").length, 4);
    console.log("PASS UI configuração: tela UNKNOWN reconfirma só por ação explícita com a mesma chave, sem duplicar");

    // CLIENTE A: placa PREPARED somente leitura; placa ACTIVE própria configurável.
    const clientA = await login(users.a);
    const preparedClient = await clientA.request(preparedPath);
    assert.equal(preparedClient.response.status, 200);
    assert.ok(preparedClient.html.includes('data-testid="configuration-unavailable"'));
    assert.ok(!preparedClient.html.includes('id="destination_url"'));
    assert.ok(!(await clientA.request(preparedPath + pending.url.search)).html.includes('name="confirmation"'));
    const activePath = pathOf(plates.activeA);
    const active = await clientA.request(activePath);
    assert.ok(active.html.includes('id="destination_url"'));
    assert.ok(!active.html.includes('data-testid="not-active-note"'));
    const before = configurations();
    // Forms adulterados apontando para a placa PREPARED: recusados no servidor.
    expectStatus(await post(clientA, activePath, editForm(active.html), { plate_id: plates.preparedA, destination_url: "https://a.example.com/" }), preparedPath, "not-allowed");
    expectStatus(await post(clientA, preparedPath, pending.form, { idempotency_key: `cfg-${randomUUID()}`, base_revision: "4" }), preparedPath, "not-allowed");
    assert.equal(configurations(), before);
    const clientReview = await review(clientA, activePath, "https://a.example.com/menu");
    expectStatus(await post(clientA, activePath, clientReview.form), activePath, "published");
    assert.equal(plateRow(plates.activeA).split("|").slice(0, 2).join("|"), "ACTIVE|1");
    console.log("PASS UI configuração: CLIENTE só configura placa ACTIVE própria; PREPARED somente leitura e POST adulterado recusado");

    // CLIENTE B e placa de outra empresa: indisponível, sem vazamento.
    const clientB = await login(users.b);
    assert.equal((await clientB.request(activePath)).response.status, 404);
    assert.equal((await clientB.request(`/app/nfc/${randomUUID()}`)).response.status, 404);
    assert.equal((await clientB.request("/app/nfc/invalid")).response.status, 404);
    const beforeB = configurations();
    expectStatus(await post(clientB, pathOf(plates.activeB), clientReview.form), "/app/nfc", "unavailable");
    expectStatus(await post(clientB, pathOf(plates.activeB), editForm(active.html), { destination_url: "https://b.example.com/" }), "/app/nfc", "unavailable");
    // ADMIN com empresa A selecionada não alcança placa de B pelo formulário.
    expectStatus(await post(admin, preparedPath, editForm(initial.html), { plate_id: plates.activeB, destination_url: "https://b.example.com/" }), "/app/nfc", "unavailable");
    assert.equal(configurations(), beforeB);
    const listB = await clientB.request("/app/nfc?status=unavailable");
    assert.ok(listB.html.includes("Placa indisponível nesta empresa."));
    assert.ok(!listB.html.includes(codes.activeA) && listB.html.includes(codes.activeB));
    console.log("PASS UI configuração: CLIENTE B e contexto cruzado recebem 404/indisponível sem mutation");

    // Anônimo: sem sessão não há leitura nem publicação.
    const anonymous = session();
    const anonymousGet = await anonymous.request(activePath);
    assert.ok([303, 307].includes(anonymousGet.response.status));
    assert.equal(new URL(anonymousGet.response.headers.get("location"), origin).pathname, "/login");
    const anonymousPost = await post(anonymous, activePath, clientReview.form);
    assert.ok([303, 307].includes(anonymousPost.response.status));
    assert.equal(new URL(anonymousPost.response.headers.get("location"), origin).pathname, "/login");
    assert.equal(configurations(), beforeB);
    console.log("PASS UI configuração: anônimo redirecionado ao login sem mutation");
  } finally {
    // A/B são fixtures do harness; o gatilho de imutabilidade é desligado só nesta transação local.
    sql(`begin;
      alter table public.nfc_plate_configurations disable trigger nfc_plate_configurations_immutable;
      update public.nfc_plates set current_configuration_id = null, configuration_revision = 0 where organization_id in (${organizations});
      delete from public.nfc_plate_configurations where organization_id in (${organizations});
      alter table public.nfc_plate_configurations enable trigger nfc_plate_configurations_immutable;
      delete from public.nfc_plates where organization_id in (${organizations});
      commit;`);
    assert.equal(sql(`select count(*) from public.nfc_plates where organization_id in (${organizations});`).trim(), "0");
    assert.equal(configurations(), "");
    console.log("Fixtures de configuração de placas (UI) removidas do banco local.");
  }
}
