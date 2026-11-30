// Chamado apenas pelo harness local (test-rls-api.mjs): JWTs reais, PostgREST local e modulos do servidor.
// Incremento 08B: associacao placa x menu (MENU administrativo), alcance, concorrencia e isolamento.
import assert from "node:assert/strict";
import { ensureMenuPhoto, locationIdentityBase } from "./test-identity-fixture.mjs";
import { randomBytes } from "node:crypto";
import { createMenu, newMenuIdempotencyKey, publishMenu, saveMenuDraft } from "../src/lib/nfc/menus.ts";
import { configurePlateDirect, newIdempotencyKey } from "../src/lib/nfc/plate-configuration.ts";
import { configurePlateMenu, newPlateMenuIdempotencyKey } from "../src/lib/nfc/plate-menu-configuration.ts";

export async function testNfcPlateMenu({ users, orgA, orgB, anonymous, sql }) {
  const admin = users.admin.client;
  const success = (result) => { assert.equal(result.error?.code ?? null, null, "Operacao autorizada falhou"); return result.data; };
  const timed = async (promise) => { const t = Date.now(); const result = await promise; return { result, ms: Date.now() - t }; };
  const plate = (organizationId, status = "PREPARED") => sql(`insert into public.nfc_plates(organization_id,public_code,status,created_by)
    values ('${organizationId}','${randomBytes(16).toString("base64url")}','${status}','${users.admin.id}') returning id;`).trim().split("\n")[0];
  const plateState = async (id) => success(await admin.from("nfc_plates").select("status, configuration_revision, current_configuration_id").eq("id", id).single());
  const menuState = async (id) => success(await admin.from("nfc_menus").select("draft_revision, publication_revision, scope_revision").eq("id", id).single());
  const associate = (user, plateId, baseRevision, menuId, idempotencyKey = newPlateMenuIdempotencyKey()) =>
    configurePlateMenu(users[user].client, { plateId, baseRevision, menuId, idempotencyKey });
  const publishedMenu = async (organizationId, name) => {
    const created = await createMenu(admin, { organizationId, idempotencyKey: newMenuIdempotencyKey("create") });
    await saveMenuDraft(admin, { menuId: created.menu.id, baseRevision: 1, content: { displayName: name, description: null, theme: "LIGHT",
      buttons: [{ position: 1, type: "WEBSITE", title: "Site", destinationUrl: `https://${name.toLowerCase()}.example.com/`, visible: true }] } });
    const published = await publishMenu(admin, { menuId: created.menu.id, baseDraftRevision: 2, basePublicationRevision: 0, baseScopeRevision: 0,
      baseIdentityRevision: ensureMenuPhoto(sql, created.menu.id), baseLocationIdentityRevision: locationIdentityBase(sql, created.menu.id), idempotencyKey: newMenuIdempotencyKey("publish") });
    assert.equal(published.status, "CONFIRMED");
    return created.menu.id;
  };
  // Publica o rascunho atual com as bases lidas AGORA (alcance lido antes de qualquer corrida).
  const publishWith = (user, menuId, base, idempotencyKey = newMenuIdempotencyKey("publish")) => publishMenu(users[user].client,
    { menuId, baseDraftRevision: base.draft_revision, basePublicationRevision: base.publication_revision, baseScopeRevision: base.scope_revision,
      baseIdentityRevision: ensureMenuPhoto(sql, menuId), baseLocationIdentityRevision: locationIdentityBase(sql, menuId), idempotencyKey });

  const m1 = await publishedMenu(orgA, "MenuUm");
  const m2 = await publishedMenu(orgA, "MenuDois");
  const unpublished = (await createMenu(admin, { organizationId: orgA, idempotencyKey: newMenuIdempotencyKey("create") })).menu.id;
  const mb = await publishedMenu(orgB, "MenuB");

  // Basico: associacao, replay, N2, isolamento e ativacao em MENU (08C).
  const p1 = plate(orgA);
  const k1 = newPlateMenuIdempotencyKey();
  const first = await associate("admin", p1, 0, m1, k1);
  assert.equal(first.status, "CONFIRMED"); assert.equal(first.outcome, "COMMITTED"); assert.equal(first.menuId, m1);
  assert.equal((await associate("admin", p1, 0, m1, k1)).outcome, "IDEMPOTENT_REPLAY");
  assert.deepEqual(await associate("admin", p1, 0, m2, k1), { status: "ABORTED", reason: "IDEMPOTENCY_CONFLICT" });
  assert.deepEqual(await associate("admin", p1, 1, unpublished), { status: "ABORTED", reason: "MENU_UNAVAILABLE" });
  assert.deepEqual(await associate("admin", p1, 1, mb), { status: "ABORTED", reason: "FORBIDDEN" });
  for (const user of ["a", "multi", "b", "none"]) assert.deepEqual(await associate(user, p1, 1, m2), { status: "ABORTED", reason: "FORBIDDEN" }, user);
  assert.equal((await anonymous.rpc("nfc_configure_plate_menu", { plate_id: p1, base_revision: 1, menu_id: m2, idempotency_key: "anon-pm" })).error?.code, "42501");
  const activePlate = plate(orgA);
  assert.equal((await configurePlateDirect(admin, { plateId: activePlate, baseRevision: 0, idempotencyKey: newIdempotencyKey(),
    destinationUrl: "https://ativa-08b.example.com/" })).status, "CONFIRMED");
  sql(`update public.nfc_plates set status = 'ACTIVE' where id = '${activePlate}';`);
  assert.deepEqual(await associate("admin", activePlate, 1, unpublished), { status: "ABORTED", reason: "MENU_UNAVAILABLE" }, "ACTIVE: menu nao publicado");
  // 08C (C2): menu publicado com botao utilizavel => ativacao em MENU permitida.
  const activation = await admin.rpc("nfc_activate_plate", { plate_id: p1, expected_status: "PREPARED", base_configuration_revision: 1, idempotency_key: `act-08b-1-${Date.now()}` });
  assert.equal(activation.error, null); assert.equal(activation.data.outcome, "COMMITTED");
  const clientDirect = await configurePlateDirect(users.a.client, { plateId: activePlate, baseRevision: 1, idempotencyKey: newIdempotencyKey(),
    destinationUrl: "https://ativa-08b.example.com/novo" });
  assert.equal(clientDirect.status, "CONFIRMED", "CLIENTE segue com DIRECT em placa ACTIVE");
  assert.deepEqual(success(await users.b.client.from("nfc_plate_configurations").select("menu_id").eq("plate_id", p1)), []);
  assert.equal(success(await users.a.client.from("nfc_plate_configurations").select("menu_id").eq("plate_id", p1)).length, 1);
  console.log("PASS placa x menu: associacao/replay/23505, menu nao publicado e de outra empresa, CLIENTE/B/sem vinculo/anonimo negados, ACTIVE com menu nao publicado recusado, ativacao em MENU (08C) e DIRECT do CLIENTE preservado");

  // Concorrencia 1: mesma placa, quatro associacoes simultaneas sobre a mesma base -> uma vence.
  const p2 = plate(orgA);
  const scopeBefore = (await menuState(m2)).scope_revision;
  const raced = await Promise.all(["admin", "admin2", "admin", "admin2"].map(user => timed(associate(user, p2, 0, m2))));
  assert.equal(raced.filter(r => r.result.status === "CONFIRMED").length, 1, JSON.stringify(raced));
  assert.ok(raced.filter(r => r.result.status !== "CONFIRMED").every(r => r.result.reason === "REVISION_CONFLICT"));
  assert.ok(raced.every(r => r.ms < 5000), `respostas imediatas: ${raced.map(r => r.ms).join(",")} ms`);
  assert.equal((await menuState(m2)).scope_revision, scopeBefore + 1, "alcance incrementado exatamente uma vez");
  // Concorrencia 2: placas diferentes no mesmo menu ao mesmo tempo -> todas entram, alcance soma exatamente.
  const many = [plate(orgA), plate(orgA), plate(orgA, "INACTIVE")];
  const scopeMany = (await menuState(m1)).scope_revision;
  const shared = await Promise.all(many.map((id, index) => associate(index % 2 ? "admin2" : "admin", id, 0, m1)));
  assert.ok(shared.every(r => r.status === "CONFIRMED"), JSON.stringify(shared));
  assert.equal((await menuState(m1)).scope_revision, scopeMany + 3);
  console.log("PASS placa x menu: 4 associacoes simultaneas da mesma placa -> 1 commit e PT409 imediato; 3 placas simultaneas no mesmo menu -> alcance +3 exato");

  // Concorrencia 3: associacao x publicacao do mesmo menu (3 rodadas). Publicar com o alcance lido antes da corrida
  // so pode vencer se a associacao ainda nao confirmou; nunca publica com alcance desatualizado.
  for (let round = 0; round < 3; round += 1) {
    const target = plate(orgA);
    const base = await menuState(m1);
    const [assoc, pub] = await Promise.all([associate("admin2", target, 0, m1), publishWith("admin", m1, base)]);
    assert.equal(assoc.status, "CONFIRMED", JSON.stringify(assoc));
    assert.ok(pub.status === "CONFIRMED" || pub.reason === "REVISION_CONFLICT", JSON.stringify(pub));
    const after = await menuState(m1);
    assert.equal(after.scope_revision, base.scope_revision + 1);
    if (pub.status === "CONFIRMED") {
      const stored = success(await admin.from("nfc_menu_publications").select("scope_revision").eq("id", pub.publicationId).single());
      assert.equal(stored.scope_revision, base.scope_revision, "publicacao registra exatamente o alcance revisado");
    }
  }
  // Concorrencia 4: troca M1 -> M2 x publicacoes simultaneas dos dois menus (ordem de travas placa -> menus).
  for (let round = 0; round < 3; round += 1) {
    const moving = plate(orgA);
    assert.equal((await associate("admin", moving, 0, m1)).status, "CONFIRMED");
    const [b1, b2] = [await menuState(m1), await menuState(m2)];
    const outcomes = await Promise.all([timed(associate("admin", moving, 1, m2)), timed(publishWith("admin2", m1, b1)), timed(publishWith("multi", m2, b2))]);
    assert.equal(outcomes[0].result.status, "CONFIRMED", JSON.stringify(outcomes[0]));
    for (const { result } of outcomes.slice(1)) assert.ok(result.status === "CONFIRMED" || result.reason === "REVISION_CONFLICT", JSON.stringify(result));
    assert.ok(outcomes.every(o => o.ms < 5000), `sem espera longa/deadlock: ${outcomes.map(o => o.ms).join(",")} ms`);
    const [a1, a2] = [await menuState(m1), await menuState(m2)];
    assert.equal(a1.scope_revision, b1.scope_revision + 1); assert.equal(a2.scope_revision, b2.scope_revision + 1);
  }
  // Concorrencia 5: desassociacao (DIRECT) x publicacao.
  const leaving = plate(orgA);
  assert.equal((await associate("admin", leaving, 0, m2)).status, "CONFIRMED");
  const before = await menuState(m2);
  const [direct, pub] = await Promise.all([
    configurePlateDirect(admin, { plateId: leaving, baseRevision: 1, idempotencyKey: newIdempotencyKey(), destinationUrl: "https://saiu-do-menu.example.com/" }),
    publishWith("multi", m2, before)]);
  assert.equal(direct.status, "CONFIRMED"); assert.ok(pub.status === "CONFIRMED" || pub.reason === "REVISION_CONFLICT");
  assert.equal((await menuState(m2)).scope_revision, before.scope_revision + 1);
  console.log("PASS placa x menu: associacao x publicacao, troca x publicacao dos dois menus e desassociacao x publicacao sem alcance desatualizado nem deadlock");

  // Repeticoes simultaneas com a MESMA chave: associacao e desassociacao incrementam o alcance uma unica vez.
  const p4 = plate(orgA);
  const sameKey = newPlateMenuIdempotencyKey();
  const scopeSame = (await menuState(m1)).scope_revision;
  const sameRuns = await Promise.all([0, 1, 2, 3].map(() => associate("admin", p4, 0, m1, sameKey)));
  assert.ok(sameRuns.every(r => r.status === "CONFIRMED"), JSON.stringify(sameRuns));
  assert.equal(sameRuns.filter(r => r.outcome === "COMMITTED").length, 1);
  assert.equal((await menuState(m1)).scope_revision, scopeSame + 1, "associacao repetida: alcance +1 uma vez");
  const leaveKey = newIdempotencyKey();
  const scopeLeave = (await menuState(m1)).scope_revision;
  const leaveRuns = await Promise.all([0, 1, 2, 3].map(() => configurePlateDirect(admin, { plateId: p4, baseRevision: 1, idempotencyKey: leaveKey,
    destinationUrl: "https://p4-saiu.example.com/" })));
  assert.ok(leaveRuns.every(r => r.status === "CONFIRMED"), JSON.stringify(leaveRuns));
  assert.equal(leaveRuns.filter(r => r.outcome === "COMMITTED").length, 1);
  assert.equal((await menuState(m1)).scope_revision, scopeLeave + 1, "desassociacao repetida: alcance +1 uma vez");
  assert.equal((await plateState(p4)).configuration_revision, 2);

  // Repeticao antiga de DIRECT com a placa atualmente em MENU: nada muda; a resposta informa a configuracao atual.
  const p5 = plate(orgA);
  const oldKey = newIdempotencyKey();
  const oldRequest = { plateId: p5, baseRevision: 0, idempotencyKey: oldKey, destinationUrl: "https://p5-antigo.example.com/" };
  assert.equal((await configurePlateDirect(admin, oldRequest)).status, "CONFIRMED");
  assert.equal((await associate("admin", p5, 1, m2)).status, "CONFIRMED");
  const snapshot = async () => JSON.stringify([await plateState(p5), await menuState(m1), await menuState(m2),
    success(await admin.from("nfc_plate_configurations").select("id").eq("plate_id", p5)).length,
    success(await admin.from("nfc_plate_status_transitions").select("id").eq("plate_id", p5)).length,
    success(await admin.from("nfc_menu_publications").select("id").in("menu_id", [m1, m2])).length]);
  const beforeReplay = await snapshot();
  const raw = await admin.rpc("nfc_configure_plate_direct", { plate_id: p5, base_revision: 0, idempotency_key: oldKey, destination_url: oldRequest.destinationUrl });
  assert.equal(raw.error, null);
  assert.equal(raw.data.outcome, "IDEMPOTENT_REPLAY");
  assert.equal(raw.data.current.mode, "MENU"); assert.equal(raw.data.current.menuId, m2); assert.equal(raw.data.current.destinationUrl, null);
  const viaModule = await configurePlateDirect(admin, oldRequest);
  assert.deepEqual(viaModule, { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" }, "modulo DIRECT nao exibe MENU como destino; a tela recarrega");
  assert.equal(await snapshot(), beforeReplay, "repeticao nao altera placa, alcance, revisoes, configuracoes, transicoes nem publicacoes");

  // PT409 de alcance em transacao real: nenhuma publicacao nova e ponteiro intacto.
  const stale = await menuState(m2);
  const pubsBefore = success(await admin.from("nfc_menu_publications").select("id").eq("menu_id", m2)).length;
  const pointerBefore = success(await admin.from("nfc_menus").select("current_publication_id, publication_revision").eq("id", m2).single());
  const staleKey = newMenuIdempotencyKey("publish");
  assert.deepEqual(await publishWith("admin", m2, { ...stale, scope_revision: stale.scope_revision - 1 }, staleKey),
    { status: "ABORTED", reason: "REVISION_CONFLICT" });
  assert.equal(success(await admin.from("nfc_menu_publications").select("id").eq("menu_id", m2)).length, pubsBefore);
  assert.deepEqual(success(await admin.from("nfc_menus").select("current_publication_id, publication_revision").eq("id", m2).single()), pointerBefore);
  assert.deepEqual(success(await admin.from("nfc_menu_publications").select("id").eq("idempotency_key", staleKey)), []);
  console.log("PASS placa x menu: repeticoes simultaneas (mesma chave) de associacao e desassociacao com alcance +1 unico; DIRECT antigo repetido com placa em MENU sem efeito (resposta = configuracao atual; modulo UNKNOWN); PT409 de alcance sem publicacao nem mudanca de ponteiro");

  // Resposta perdida na associacao: reenviar a mesma chave reconcilia sem revisao ou alcance duplicados.
  const p3 = plate(orgA);
  const lostKey = newPlateMenuIdempotencyKey();
  const scopeLost = (await menuState(m2)).scope_revision;
  const controller = new AbortController();
  const lost = await configurePlateMenu({ rpc: (fn, args) => { const p = admin.rpc(fn, args).abortSignal(controller.signal); controller.abort(); return p; } },
    { plateId: p3, baseRevision: 0, menuId: m2, idempotencyKey: lostKey });
  assert.ok(lost.status === "UNKNOWN" || lost.status === "CONFIRMED", JSON.stringify(lost));
  const reconciled = await associate("admin", p3, 0, m2, lostKey);
  assert.equal(reconciled.status, "CONFIRMED"); assert.equal(reconciled.revision, 1);
  assert.equal((await associate("admin", p3, 0, m2, lostKey)).outcome, "IDEMPOTENT_REPLAY");
  assert.equal((await plateState(p3)).configuration_revision, 1);
  assert.equal((await menuState(m2)).scope_revision, scopeLost + 1);
  // Alcance derivado da configuracao vigente: leitura para a futura confirmacao (revisao ANTES da lista).
  const scopeRead = (await menuState(m2)).scope_revision;
  const configs = success(await admin.from("nfc_plate_configurations").select("id").eq("menu_id", m2));
  const current = success(await admin.from("nfc_plates").select("id, current_configuration_id").eq("organization_id", orgA))
    .filter(p => configs.some(c => c.id === p.current_configuration_id));
  assert.ok(current.length >= 1 && current.some(p => p.id === p3), "lista de placas atuais de M2 legivel por RLS");
  assert.equal((await menuState(m2)).scope_revision, scopeRead, "alcance estavel durante a leitura");
  console.log(`PASS placa x menu: resposta perdida (${lost.status}) reconciliada; alcance e lista de placas legiveis para a futura confirmacao`);
  return { menuPlate: { plateId: p1, revision: (await plateState(p1)).configuration_revision, menuId: m2 } };
}
