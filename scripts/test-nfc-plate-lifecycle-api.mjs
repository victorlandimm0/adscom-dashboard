// Chamado apenas pelo harness local (test-rls-api.mjs): JWTs reais do Auth local, PostgREST
// local e o proprio modulo de servidor. Sem env, credenciais ou destino proprios.
// Fixtures em A/B do harness; a limpeza global remove transicoes, revisoes e placas.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { configurePlateDirect, newIdempotencyKey } from "../src/lib/nfc/plate-configuration.ts";
import { activatePlate, newActivationKey } from "../src/lib/nfc/plate-lifecycle.ts";

const rpcName = "nfc_activate_plate";

export async function testNfcPlateLifecycle({ users, orgA, orgB, anonymous, sql }) {
  const admin = users.admin.client;
  const success = (result) => {
    assert.equal(result.error?.code ?? null, null, "Operacao autorizada do ciclo de vida falhou");
    return result.data;
  };
  const denied = (result) => assert.equal(result.error?.code, "42501", "Esperado bloqueio do ciclo de vida");
  const insertPlate = (organizationId, status) => sql(`insert into public.nfc_plates(organization_id,public_code,status,created_by)
    values ('${organizationId}','${randomBytes(16).toString("base64url")}','${status}','${users.admin.id}') returning id;`).trim().split("\n")[0];
  const configure = async (user, plateId, baseRevision, destinationUrl) => {
    const result = await configurePlateDirect(users[user].client, { plateId, baseRevision, idempotencyKey: newIdempotencyKey(), destinationUrl });
    assert.equal(result.status, "CONFIRMED", JSON.stringify(result));
  };
  const activate = (user, plateId, expectedStatus, baseConfigurationRevision, idempotencyKey = newActivationKey()) =>
    activatePlate(users[user].client, { plateId, expectedStatus, baseConfigurationRevision, idempotencyKey });
  const plateState = async (id) => success(await admin.from("nfc_plates").select("status, lifecycle_revision, configuration_revision, current_configuration_id").eq("id", id).single());
  const transitionsOf = async (id) => success(await admin.from("nfc_plate_status_transitions").select("*").eq("plate_id", id).order("lifecycle_revision"));
  const timed = async (promise) => { const t = Date.now(); const result = await promise; return { result, ms: Date.now() - t }; };

  const L1 = insertPlate(orgA, "PREPARED"), L2 = insertPlate(orgA, "PREPARED"), L3 = insertPlate(orgA, "INACTIVE");
  const L4 = insertPlate(orgB, "PREPARED"), L5 = insertPlate(orgA, "PREPARED");
  for (const id of [L1, L2, L3, L4]) await configure("admin", id, 0, `https://life.example.com/${id}`);

  // ADMIN: ativacao, replay, conflito de chave, transicao duplicada recusada sem laco de retentativa.
  const key1 = newActivationKey();
  const first = await activate("admin", L1, "PREPARED", 1, key1);
  assert.equal(first.status, "CONFIRMED"); assert.equal(first.outcome, "COMMITTED"); assert.equal(first.lifecycleRevision, 1);
  assert.deepEqual(await activate("admin", L1, "PREPARED", 1, key1), { ...first, outcome: "IDEMPOTENT_REPLAY" });
  assert.deepEqual(await activate("admin", L1, "INACTIVE", 1, key1), { status: "ABORTED", reason: "IDEMPOTENCY_CONFLICT" });
  const duplicate = await timed(activate("admin2", L1, "PREPARED", 1));
  assert.deepEqual(duplicate.result, { status: "ABORTED", reason: "STALE_STATE" });
  assert.ok(duplicate.ms < 3000, `PT409 imediato, sem retentativa do PostgREST (${duplicate.ms} ms)`);
  const [audit] = await transitionsOf(L1);
  const stateL1 = await plateState(L1);
  assert.equal((await transitionsOf(L1)).length, 1);
  assert.equal(stateL1.status, "ACTIVE"); assert.equal(stateL1.lifecycle_revision, 1);
  assert.deepEqual({ org: audit.organization_id, from: audit.from_status, to: audit.to_status, rev: audit.lifecycle_revision,
    cfg: audit.configuration_id, cfgRev: audit.configuration_revision, key: audit.idempotency_key, by: audit.created_by, id: audit.id },
  { org: orgA, from: "PREPARED", to: "ACTIVE", rev: 1, cfg: stateL1.current_configuration_id, cfgRev: 1, key: key1, by: users.admin.id, id: first.transitionId });
  console.log("PASS ciclo de vida: ativação, replay, 23505, PT409 imediato e auditoria completa por HTTP real");

  // Precondição e validação do banco mesmo contornando o módulo (API direta).
  assert.deepEqual(await activate("admin", L5, "PREPARED", 0), { status: "ABORTED", reason: "PRECONDITION_FAILED" });
  assert.equal((await admin.rpc(rpcName, { plate_id: L5, expected_status: "PREPARED", base_configuration_revision: 0, idempotency_key: newActivationKey() })).error?.code, "PT422");
  for (const expected_status of ["ACTIVE", "prepared", null]) {
    const raw = await admin.rpc(rpcName, { plate_id: L5, expected_status, base_configuration_revision: 0, idempotency_key: newActivationKey() });
    assert.equal(raw.error?.code, "22023", String(expected_status));
  }
  assert.equal((await plateState(L5)).status, "PREPARED");
  console.log("PASS ciclo de vida: sem configuração vigente PT422; estado inválido 22023 na API direta");

  // Configuração alterada entre revisão e confirmação: conflito; reativação sobre a base atual.
  const reviewedBase = (await plateState(L3)).configuration_revision;
  await configure("admin2", L3, reviewedBase, "https://life.example.com/changed");
  assert.deepEqual(await activate("admin", L3, "INACTIVE", reviewedBase), { status: "ABORTED", reason: "STALE_STATE" });
  const reactivated = await activate("admin", L3, "INACTIVE", reviewedBase + 1);
  assert.equal(reactivated.status, "CONFIRMED"); assert.equal(reactivated.fromStatus, "INACTIVE");
  assert.equal((await transitionsOf(L3))[0].configuration_revision, 2);
  console.log("PASS ciclo de vida: mudança de configuração entre revisão e confirmação gera conflito; reativação INACTIVE -> ACTIVE");

  // Concorrência real entre administradores: exatamente uma transição.
  const racers = ["admin", "admin2", "admin", "admin2", "admin", "admin2"];
  const raced = await Promise.all(racers.map(user => timed(activate(user, L2, "PREPARED", 1))));
  const winners = raced.filter(r => r.result.status === "CONFIRMED");
  assert.equal(winners.length, 1, JSON.stringify(raced));
  assert.ok(raced.filter(r => r.result.status !== "CONFIRMED").every(r => r.result.status === "ABORTED" && r.result.reason === "STALE_STATE"), JSON.stringify(raced));
  assert.ok(raced.every(r => r.ms < 5000), `respostas imediatas: ${raced.map(r => r.ms).join(",")} ms`);
  assert.equal((await transitionsOf(L2)).length, 1);
  assert.equal((await plateState(L2)).lifecycle_revision, 1);
  console.log("PASS ciclo de vida: concorrência HTTP real entre administradores com exatamente uma transição");

  // Resposta perdida APÓS o commit: UNKNOWN; reenviar a MESMA chave recupera o resultado original.
  const lostKey = newActivationKey();
  const lost = await activatePlate({ rpc: async (fn, args) => { await admin.rpc(fn, args); throw new Error("response lost"); } },
    { plateId: L4, expectedStatus: "PREPARED", baseConfigurationRevision: 1, idempotencyKey: lostKey });
  assert.deepEqual(lost, { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" });
  const reconciled = await activate("admin", L4, "PREPARED", 1, lostKey);
  assert.equal(reconciled.status, "CONFIRMED"); assert.equal(reconciled.outcome, "IDEMPOTENT_REPLAY");
  assert.equal((await transitionsOf(L4)).length, 1);
  console.log("PASS ciclo de vida: resposta perdida reconciliada pela mesma chave, sem transição duplicada");

  // CLIENTE, sem vínculo e anônimo: nunca ativam; sem escrita direta; histórico só para ADMIN.
  const target = insertPlate(orgA, "PREPARED");
  await configure("admin", target, 0, "https://life.example.com/client");
  for (const user of ["a", "b", "multi", "none"]) {
    assert.deepEqual(await activate(user, target, "PREPARED", 1), { status: "ABORTED", reason: "FORBIDDEN" }, user);
    denied(await users[user].client.from("nfc_plates").update({ status: "ACTIVE", lifecycle_revision: 1 }).eq("id", target));
    assert.deepEqual(success(await users[user].client.from("nfc_plate_status_transitions").select("id")), [], user);
  }
  denied(await anonymous.rpc(rpcName, { plate_id: target, expected_status: "PREPARED", base_configuration_revision: 1, idempotency_key: newActivationKey() }));
  denied(await anonymous.from("nfc_plate_status_transitions").select("id"));
  denied(await admin.from("nfc_plates").update({ status: "ACTIVE" }).eq("id", target));
  denied(await admin.from("nfc_plate_status_transitions").insert({ organization_id: orgA, plate_id: target, lifecycle_revision: 1, from_status: "PREPARED",
    to_status: "ACTIVE", configuration_id: audit.configuration_id, configuration_revision: 1, idempotency_key: newActivationKey(), request_hash: "a".repeat(64), created_by: users.admin.id }));
  denied(await admin.from("nfc_plate_status_transitions").update({ to_status: "ACTIVE" }).eq("plate_id", L1));
  denied(await admin.from("nfc_plate_status_transitions").delete().eq("plate_id", L1));
  assert.equal((await plateState(target)).status, "PREPARED");
  assert.equal(success(await admin.from("nfc_plate_status_transitions").select("id").in("organization_id", [orgA, orgB])).length, 4);
  console.log("PASS ciclo de vida: CLIENTE A/B/multi/sem vínculo e anônimo negados; sem DML direto; histórico somente ADMIN");

  // Revogação do ADMIN com o mesmo JWT.
  sql(`delete from public.user_global_roles where user_id='${users.admin2.id}' and role='ADMIN_ADSCOM';`);
  try {
    assert.deepEqual(await activate("admin2", target, "PREPARED", 1), { status: "ABORTED", reason: "FORBIDDEN" });
  } finally {
    sql(`insert into public.user_global_roles(user_id,role) values ('${users.admin2.id}','ADMIN_ADSCOM');`);
  }
  console.log("PASS ciclo de vida: ADMIN revogado negado com o mesmo JWT");

  // Isolamento: corpo e wrapper recusam transação mais fraca que SERIALIZABLE (55000).
  for (const call of [`nfc_private.activate_plate('${target}','PREPARED',1,'iso-body')`, `public.nfc_activate_plate('${target}','PREPARED',1,'iso-wrap')`]) {
    let failure = "";
    try {
      sql(`begin isolation level read committed;
        set local request.jwt.claims = '{"sub":"${users.admin.id}","role":"authenticated"}';
        set local role authenticated;
        select ${call};
        rollback;`);
    } catch (error) {
      failure = String(error.stderr ?? "");
    }
    assert.match(failure, /serializable required/, call);
  }
  assert.equal((await plateState(target)).status, "PREPARED");
  console.log("PASS ciclo de vida: READ COMMITTED recusado (55000) no corpo e no wrapper");
}
