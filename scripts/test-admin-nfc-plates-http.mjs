// Somente fixtures do harness local; nenhuma URL/credencial remota é aceita aqui.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";

export async function testAdminNfcPlates({ users, orgA, orgB, sql, session, login, formFields, admin, post, expectRedirect }) {
  const path = `/admin/empresas/${orgA}`;
  const snapshot = () => sql(`select id,organization_id,location_id,public_code,status,created_at,created_by from public.nfc_plates where organization_id in ('${orgA}','${orgB}') order by id;`);
  const locationName = `TESTE PLACA UNIDADE ${randomUUID()}`;
  const contextForm = (template, organizationId) => {
    // Simula argumento vinculado adulterado no POST HTML da Server Action.
    const form = new FormData();
    let replaced = false;
    for (const [key, value] of template) {
      if (typeof value === "string" && value.includes(orgA)) replaced = true;
      form.set(key, typeof value === "string" ? value.replaceAll(orgA, organizationId) : value);
    }
    assert.ok(replaced, "O formulário deve carregar o contexto vinculado da empresa");
    return form;
  };
  try {
    const locA = sql(`insert into public.locations(organization_id,name) values ('${orgA}','${locationName} A') returning id;`).trim().split("\n")[0];
    const locB = sql(`insert into public.locations(organization_id,name) values ('${orgB}','${locationName} B') returning id;`).trim().split("\n")[0];
    const detail = await admin.request(path);
    assert.ok(detail.html.includes("Nenhuma placa NFC cadastrada."));
    const create = formFields(detail.html, 'id="plate-location"');
    assert.equal(create.has("organization_id"), false);
    assert.equal(create.has("public_code"), false);

    for (const [location_id, status] of [["invalid", "invalid-id"], [randomUUID(), "unavailable"], [locB, "unavailable"]]) {
      expectRedirect(await post(admin, path, create, { location_id }), `${path}?status=${status}`);
    }
    for (const [id, status] of [["invalid", "invalid-id"], [randomUUID(), "unavailable"]]) {
      expectRedirect(await post(admin, path, contextForm(create, id), { location_id: "" }), `/admin/empresas?status=${status}`);
    }
    assert.equal(snapshot(), "", "Falhas de validação não podem criar placas");

    // Campos extras adulterados são ignorados: tenant, código, estado e autoria vêm do servidor/banco.
    const injected = "AAAAAAAAAAAAAAAAAAAAAA";
    expectRedirect(await post(admin, path, create, { location_id: "", public_code: injected, status: "ACTIVE", organization_id: orgB, created_by: users.a.id, id: randomUUID() }), `${path}?status=plate-created`);
    expectRedirect(await post(admin, path, create, { location_id: locA }), `${path}?status=plate-created`);
    const rows = await users.admin.client.from("nfc_plates").select("id,organization_id,location_id,public_code,status,created_by")
      .in("organization_id", [orgA, orgB]).order("created_at").order("id");
    assert.equal(rows.error, null);
    assert.equal(rows.data.length, 2);
    for (const plate of rows.data) {
      assert.equal(plate.organization_id, orgA);
      assert.equal(plate.status, "PREPARED");
      assert.equal(plate.created_by, users.admin.id);
      assert.match(plate.public_code, /^[A-Za-z0-9_-]{21}[AQgw]$/);
      assert.notEqual(plate.public_code, injected);
    }
    assert.deepEqual(rows.data.map(plate => plate.location_id).sort(), [locA, null].sort());
    const plateB = await users.admin.client.from("nfc_plates")
      .insert({ organization_id: orgB, location_id: locB, public_code: randomBytes(16).toString("base64url") }).select("public_code").single();
    assert.equal(plateB.error, null);

    const listed = await admin.request(`${path}?status=plate-created`);
    assert.ok(listed.html.includes("Placa NFC cadastrada no estado Preparada."));
    for (const plate of rows.data) assert.ok(listed.html.includes(plate.public_code));
    assert.ok(listed.html.includes("Estado: <!-- -->Preparada") || listed.html.includes("Estado: Preparada"));
    assert.ok(listed.html.includes(`${locationName} A`));
    assert.ok(!listed.html.includes(plateB.data.public_code));
    console.log("PASS placas admin: estado vazio, unidade validada no tenant, contexto adulterado, campos injetados ignorados e listagem isolada");

    const before = snapshot();
    for (const [profile, browser, destination] of [["anônimo", session(), "/login"], ["CLIENTE A", await login(users.a), "/app"], ["CLIENTE B", await login(users.b), "/app"]]) {
      expectRedirect(await post(browser, path, create, { location_id: "" }), destination);
      assert.equal(snapshot(), before);
      console.log(`PASS placas admin: ${profile} sem mutation`);
    }
    const revoked = await login(users.admin2);
    sql(`delete from public.user_global_roles where user_id='${users.admin2.id}' and role='ADMIN_ADSCOM';`);
    try {
      expectRedirect(await post(revoked, path, create, { location_id: "" }), "/app");
      assert.equal(snapshot(), before);
    } finally {
      sql(`insert into public.user_global_roles(user_id,role) values ('${users.admin2.id}','ADMIN_ADSCOM');`);
    }

    // Visão somente leitura do CLIENTE na empresa atual.
    const clientA = await login(users.a);
    const pageA = await clientA.request("/app/nfc");
    assert.equal(pageA.response.status, 200);
    for (const plate of rows.data) assert.ok(pageA.html.includes(plate.public_code));
    assert.ok(!pageA.html.includes(plateB.data.public_code));
    assert.ok(!pageA.html.includes('id="plate-location"'));
    const pageB = await (await login(users.b)).request("/app/nfc");
    assert.ok(pageB.html.includes(plateB.data.public_code));
    for (const plate of rows.data) assert.ok(!pageB.html.includes(plate.public_code));
    console.log("PASS placas: revogação de ADMIN e visão somente leitura isolada para CLIENTE A/B");
  } finally {
    // A/B são exclusivamente fixtures do harness; remove só dados desta execução.
    sql(`begin;
      delete from public.nfc_plates where organization_id in ('${orgA}','${orgB}');
      delete from public.locations where organization_id in ('${orgA}','${orgB}') and name like '${locationName}%';
      commit;`);
    assert.equal(snapshot(), "");
    console.log("Fixtures de placas administrativas removidas do banco local.");
  }
}
