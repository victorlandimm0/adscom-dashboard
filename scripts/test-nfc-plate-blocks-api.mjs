// Chamado apenas pelo harness local (test-rls-api.mjs): JWTs reais do Auth local, PostgREST
// local e o proprio modulo de servidor. Sem env, credenciais ou destino proprios.
// Fixtures em A/B do harness; a limpeza global remove bloqueios, transicoes, revisoes e placas.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { configurePlateDirect, newIdempotencyKey } from "../src/lib/nfc/plate-configuration.ts";
import { activatePlate, newActivationKey } from "../src/lib/nfc/plate-lifecycle.ts";
import { blockPlate, newBlockKey, newUnblockKey, unblockPlate } from "../src/lib/nfc/plate-blocks.ts";

const container = "supabase_db_adscom-dashboard";
const reason = "Uso indevido detectado na placa";

// Sessao psql LOCAL que segura a transacao de um ADMIN (pg_sleep) para provar ordens de commit
// e conflitos reais de serializacao contra chamadas simultaneas pelo PostgREST.
function heldTransaction(userId, call, seconds = 1.5) {
  return new Promise((resolve) => {
    const child = spawn("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"],
      { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let stdout = "", stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(`begin isolation level serializable;
      set local request.jwt.claims = '{"sub":"${userId}","role":"authenticated"}';
      set local role authenticated;
      select ${call};
      select pg_sleep(${seconds});
      commit;`);
  });
}

export async function testNfcPlateBlocks({ users, orgA, orgB, anonymous, sql }) {
  const admin = users.admin.client;
  const success = (result) => {
    assert.equal(result.error?.code ?? null, null, "Operacao autorizada de bloqueio falhou");
    return result.data;
  };
  const denied = (result) => assert.equal(result.error?.code, "42501", "Esperado bloqueio de acesso");
  const insertPlate = (organizationId, status) => sql(`insert into public.nfc_plates(organization_id,public_code,status,created_by)
    values ('${organizationId}','${randomBytes(16).toString("base64url")}','${status}','${users.admin.id}') returning id;`).trim().split("\n")[0];
  const configured = async (organizationId, status) => {
    const id = insertPlate(organizationId, status);
    const result = await configurePlateDirect(admin, { plateId: id, baseRevision: 0, idempotencyKey: newIdempotencyKey(), destinationUrl: `https://block.example.com/${id}` });
    assert.equal(result.status, "CONFIRMED");
    return id;
  };
  const block = (user, plateId, idempotencyKey = newBlockKey(), why = reason) => blockPlate(users[user].client, { plateId, idempotencyKey, reason: why });
  const unblock = (user, plateId, expectedBlockId, idempotencyKey = newUnblockKey(), why = "Bloqueio revisado pela equipe") =>
    unblockPlate(users[user].client, { plateId, expectedBlockId, idempotencyKey, reason: why });
  const activate = (user, plateId, expectedStatus = "PREPARED", base = 1, key = newActivationKey()) =>
    activatePlate(users[user].client, { plateId, expectedStatus, baseConfigurationRevision: base, idempotencyKey: key });
  const state = (id) => sql(`select status||'|'||lifecycle_revision from public.nfc_plates where id='${id}';`).trim();
  const openBlocks = (id) => Number(sql(`select count(*) from public.nfc_security_blocks where plate_id='${id}' and released_at is null;`).trim());
  const openBlockId = (id) => sql(`select id from public.nfc_security_blocks where plate_id='${id}' and released_at is null;`).trim();
  const transitions = (id) => Number(sql(`select count(*) from public.nfc_plate_status_transitions where plate_id='${id}';`).trim());
  const timed = async (promise) => { const t = Date.now(); const result = await promise; return { result, ms: Date.now() - t }; };
  // Admin2 segura a transacao no psql; admin chama pelo PostgREST enquanto ela esta aberta.
  // Sincronizacao real: a sessao que segura a transacao ja executou a RPC (trava tomada)
  // quando seu pg_sleep aparece ativo. Evita depender do tempo de inicializacao do docker exec.
  const waitForHolder = async () => {
    for (let attempt = 0; attempt < 40; attempt++) {
      const active = sql(`select count(*) from pg_stat_activity where pid <> pg_backend_pid() and state = 'active' and query like '%pg_sleep(%';`).trim();
      if (active === "1") return;
      await delay(100);
    }
    assert.fail("Sessão que segura a transação não iniciou");
  };
  const race = async (held, viaApi) => {
    const holder = heldTransaction(users.admin2.id, held, 2);
    await waitForHolder();
    const api = await timed(viaApi());
    return { held: await holder, api };
  };

  // 1. Bloqueio, idempotência com motivo normalizado, recusas imediatas e estado preservado.
  const P1 = await configured(orgA, "PREPARED");
  const key1 = newBlockKey();
  const first = await block("admin", P1, key1);
  assert.equal(first.status, "CONFIRMED"); assert.equal(first.outcome, "COMMITTED"); assert.equal(first.released, false);
  assert.deepEqual(await block("admin", P1, key1), { ...first, outcome: "IDEMPOTENT_REPLAY" });
  const raw = await admin.rpc("nfc_block_plate", { plate_id: P1, idempotency_key: key1, reason: "  Uso indevido\tdetectado\n na placa " });
  assert.equal(success(raw).outcome, "IDEMPOTENT_REPLAY", "Motivo com espaços diferentes, mesma forma normalizada: replay");
  assert.ok(!JSON.stringify(raw.data).includes("indevido"), "Resposta não expõe o motivo");
  assert.deepEqual(await block("admin", P1, key1, "Outro motivo informado"), { status: "ABORTED", reason: "IDEMPOTENCY_CONFLICT" });
  assert.deepEqual(await block("admin2", P1, key1), { status: "ABORTED", reason: "IDEMPOTENCY_CONFLICT" }, "Mesma chave por outro ADMIN");
  const duplicate = await timed(block("admin2", P1));
  assert.deepEqual(duplicate.result, { status: "ABORTED", reason: "STALE_BLOCK" });
  assert.ok(duplicate.ms < 3000, `PT409 imediato (${duplicate.ms} ms)`);
  const refused = await timed(activate("admin", P1));
  assert.deepEqual(refused.result, { status: "ABORTED", reason: "BLOCKED" });
  assert.ok(refused.ms < 3000, `PT423 imediato, sem laço de retentativa (${refused.ms} ms)`);
  assert.equal((await admin.rpc("nfc_activate_plate", { plate_id: P1, expected_status: "PREPARED", base_configuration_revision: 1, idempotency_key: newActivationKey() })).error?.code, "PT423");
  assert.equal(state(P1), "PREPARED|0"); assert.equal(transitions(P1), 0); assert.equal(openBlocks(P1), 1);
  for (const why of ["curto", "Motivo com \u0007 sino"]) {
    assert.equal((await admin.rpc("nfc_block_plate", { plate_id: P1, idempotency_key: newBlockKey(), reason: why })).error?.code, "22023");
  }
  console.log("PASS bloqueios: aplicação, replay com motivo normalizado, 23505 com outro motivo/ADMIN, PT409 e PT423 imediatos, estado preservado");

  // 2. Desbloqueio exige o episódio exato; replay/conflito com motivo; não ativa.
  const ukey = newUnblockKey();
  assert.deepEqual(await unblock("admin", P1, "58000000-0000-4000-8000-000000000099"), { status: "ABORTED", reason: "STALE_BLOCK" });
  const released = await unblock("admin", P1, first.blockId, ukey);
  assert.equal(released.status, "CONFIRMED"); assert.equal(released.released, true);
  assert.deepEqual(await unblock("admin", P1, first.blockId, ukey), { ...released, outcome: "IDEMPOTENT_REPLAY" });
  assert.deepEqual(await unblock("admin", P1, first.blockId, ukey, "Motivo de desbloqueio diferente"), { status: "ABORTED", reason: "IDEMPOTENCY_CONFLICT" });
  assert.deepEqual(await unblock("admin", P1, first.blockId), { status: "ABORTED", reason: "STALE_BLOCK" }, "Episódio já encerrado");
  assert.deepEqual(await block("admin", P1, ukey), { status: "ABORTED", reason: "IDEMPOTENCY_CONFLICT" }, "Chave de desbloqueio não bloqueia");
  assert.equal(state(P1), "PREPARED|0"); assert.equal(transitions(P1), 0);
  const audit = success(await admin.from("nfc_security_blocks").select("*").eq("id", first.blockId).single());
  assert.deepEqual({ org: audit.organization_id, why: audit.applied_reason, by: audit.applied_by, key: audit.apply_idempotency_key,
    rwhy: audit.released_reason, rby: audit.released_by, rkey: audit.release_idempotency_key },
  { org: orgA, why: reason, by: users.admin.id, key: key1, rwhy: "Bloqueio revisado pela equipe", rby: users.admin.id, rkey: ukey });
  assert.ok(audit.applied_at && audit.released_at && audit.released_at >= audit.applied_at && /^[0-9a-f]{64}$/.test(audit.release_request_hash));
  console.log("PASS bloqueios: desbloqueio do episódio exato, replay/23505 por motivo, sem ativação automática, auditoria completa");

  // 3. Dois administradores bloqueando simultaneamente: exatamente um episódio aberto.
  const P2 = await configured(orgA, "ACTIVE");
  const racers = ["admin", "admin2", "admin", "admin2", "admin", "admin2"];
  const raced = await Promise.all(racers.map(user => timed(block(user, P2))));
  assert.equal(raced.filter(r => r.result.status === "CONFIRMED").length, 1, JSON.stringify(raced));
  assert.ok(raced.filter(r => r.result.status !== "CONFIRMED").every(r => r.result.status === "ABORTED" && r.result.reason === "STALE_BLOCK"), JSON.stringify(raced));
  assert.ok(raced.every(r => r.ms < 5000), `respostas imediatas: ${raced.map(r => r.ms).join(",")} ms`);
  assert.equal(openBlocks(P2), 1); assert.equal(state(P2), "ACTIVE|0");
  console.log("PASS bloqueios: seis bloqueios simultâneos de dois ADMINs com exatamente um episódio aberto e estado preservado");

  // 4. Conflito REAL de serialização (sem PostgREST): ativação segura no psql; bloqueio concorrente no psql recebe 40001.
  const P3 = await configured(orgA, "PREPARED");
  const holder = heldTransaction(users.admin2.id, `public.nfc_activate_plate('${P3}','PREPARED',1,'${newActivationKey()}')`, 2);
  await waitForHolder();
  const contender = await heldTransaction(users.admin.id, `public.nfc_block_plate('${P3}','${newBlockKey()}','${reason}')`, 0);
  assert.equal((await holder).code, 0);
  assert.notEqual(contender.code, 0);
  assert.match(contender.stderr, /could not serialize access/, "Conflito real de serialização no PostgreSQL");
  assert.equal(state(P3), "ACTIVE|1"); assert.equal(openBlocks(P3), 0);
  console.log("PASS bloqueios: conflito real de serialização (40001) entre ativação e bloqueio concorrentes no PostgreSQL");

  // 5. Bloqueio confirmado ANTES da ativação concorrente: a ativação é recusada (PT423).
  const P4 = await configured(orgA, "PREPARED");
  const blockFirst = await race(`public.nfc_block_plate('${P4}','${newBlockKey()}','${reason}')`, () => activate("admin", P4));
  assert.equal(blockFirst.held.code, 0, blockFirst.held.stderr);
  assert.deepEqual(blockFirst.api.result, { status: "ABORTED", reason: "BLOCKED" }, JSON.stringify(blockFirst.api));
  assert.ok(blockFirst.api.ms < 5000, `sem laço de retentativa (${blockFirst.api.ms} ms)`);
  assert.equal(state(P4), "PREPARED|0"); assert.equal(transitions(P4), 0); assert.equal(openBlocks(P4), 1);
  console.log(`PASS bloqueios: bloqueio confirmado antes impede a ativação concorrente (${blockFirst.api.ms} ms)`);

  // 6. Ativação confirmada ANTES do bloqueio concorrente: transição registrada e placa fica bloqueada (PostgREST retenta o 40001).
  const P5 = await configured(orgA, "PREPARED");
  const activationFirst = await race(`public.nfc_activate_plate('${P5}','PREPARED',1,'${newActivationKey()}')`, () => block("admin", P5));
  assert.equal(activationFirst.held.code, 0, activationFirst.held.stderr);
  assert.equal(activationFirst.api.result.status, "CONFIRMED", JSON.stringify(activationFirst.api));
  assert.ok(activationFirst.api.ms < 5000, `retentativa finita do PostgREST (${activationFirst.api.ms} ms)`);
  assert.equal(state(P5), "ACTIVE|1"); assert.equal(transitions(P5), 1); assert.equal(openBlocks(P5), 1);
  console.log(`PASS bloqueios: ativação confirmada antes permanece registrada e a placa passa a estar bloqueada (${activationFirst.api.ms} ms)`);

  // 7. Desbloqueio concorrendo com novo bloqueio e com ativação: sempre um resultado coerente.
  const P6 = await configured(orgA, "PREPARED");
  const b6 = await block("admin", P6);
  const unblockVsBlock = await race(`public.nfc_unblock_plate('${P6}','${b6.blockId}','${newUnblockKey()}','Bloqueio revisado pela equipe')`, () => block("admin", P6));
  assert.equal(unblockVsBlock.held.code, 0, unblockVsBlock.held.stderr);
  const outcome7 = unblockVsBlock.api.result;
  assert.ok((outcome7.status === "CONFIRMED" && outcome7.outcome === "COMMITTED") || (outcome7.status === "ABORTED" && outcome7.reason === "STALE_BLOCK"), JSON.stringify(outcome7));
  assert.equal(openBlocks(P6), outcome7.status === "CONFIRMED" ? 1 : 0);
  assert.ok(openBlocks(P6) <= 1);
  const open6 = openBlockId(P6);
  const unblockVsActivate = open6
    ? await race(`public.nfc_unblock_plate('${P6}','${open6}','${newUnblockKey()}','Bloqueio revisado pela equipe')`, () => activate("admin", P6))
    : await race(`public.nfc_block_plate('${P6}','${newBlockKey()}','${reason}')`, () => activate("admin", P6));
  assert.equal(unblockVsActivate.held.code, 0, unblockVsActivate.held.stderr);
  const outcome8 = unblockVsActivate.api.result;
  // Coerência: se ativou, a placa tem uma transição e nenhum bloqueio estava aberto na ordem serial.
  if (outcome8.status === "CONFIRMED") { assert.equal(state(P6), "ACTIVE|1"); assert.equal(transitions(P6), 1); assert.equal(openBlocks(P6), 0); }
  else { assert.equal(outcome8.reason, "BLOCKED", JSON.stringify(outcome8)); assert.equal(transitions(P6), 0); }
  console.log(`PASS bloqueios: desbloqueio concorrente com novo bloqueio (${outcome7.status}) e com ativação (${outcome8.status}) sem estado inconsistente`);

  // 8. Resposta perdida APÓS o commit: UNKNOWN; reconciliar com a MESMA chave e o MESMO motivo.
  const P7 = await configured(orgB, "INACTIVE");
  const lostKey = newBlockKey();
  const lost = await blockPlate({ rpc: async (fn, args) => { await admin.rpc(fn, args); throw new Error("response lost"); } },
    { plateId: P7, idempotencyKey: lostKey, reason });
  assert.deepEqual(lost, { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" });
  assert.deepEqual(await block("admin", P7, lostKey, "Motivo diferente do original"), { status: "ABORTED", reason: "IDEMPOTENCY_CONFLICT" });
  const reconciled = await block("admin", P7, lostKey);
  assert.equal(reconciled.status, "CONFIRMED"); assert.equal(reconciled.outcome, "IDEMPOTENT_REPLAY");
  assert.equal(openBlocks(P7), 1);
  assert.deepEqual(await activate("admin", P7, "INACTIVE"), { status: "ABORTED", reason: "BLOCKED" }, "Reativação de placa bloqueada recusada");
  assert.equal(state(P7), "INACTIVE|0");
  console.log("PASS bloqueios: resposta perdida reconciliada pela mesma chave e motivo; outro motivo recusado; reativação bloqueada");

  // 9. Autorização: CLIENTE, sem vínculo, anônimo e ADMIN revogado; escrita direta; motivos protegidos.
  const target = await configured(orgA, "PREPARED");
  for (const user of ["a", "b", "multi", "none"]) {
    assert.deepEqual(await block(user, target), { status: "ABORTED", reason: "FORBIDDEN" }, user);
    assert.deepEqual(await unblock(user, P2, openBlockId(P2)), { status: "ABORTED", reason: "FORBIDDEN" }, user);
    assert.deepEqual(success(await users[user].client.from("nfc_security_blocks").select("id, applied_reason")), [], user);
    denied(await users[user].client.from("nfc_security_blocks").insert({ organization_id: orgA, target_type: "PLATE", plate_id: target,
      applied_reason: reason, applied_by: users[user].id, apply_idempotency_key: newBlockKey(), apply_request_hash: "a".repeat(64) }));
  }
  assert.deepEqual(await block("a", "48000000-0000-4000-8000-000000000099"), { status: "ABORTED", reason: "FORBIDDEN" }, "Mesma negação para placa inexistente");
  denied(await anonymous.rpc("nfc_block_plate", { plate_id: target, idempotency_key: newBlockKey(), reason }));
  denied(await anonymous.rpc("nfc_unblock_plate", { plate_id: P2, expected_block_id: openBlockId(P2), idempotency_key: newUnblockKey(), reason }));
  denied(await anonymous.from("nfc_security_blocks").select("id"));
  denied(await admin.from("nfc_security_blocks").update({ applied_reason: "Motivo alterado direto" }).eq("plate_id", P2));
  denied(await admin.from("nfc_security_blocks").delete().eq("plate_id", P2));
  sql(`delete from public.user_global_roles where user_id='${users.admin2.id}' and role='ADMIN_ADSCOM';`);
  try {
    assert.deepEqual(await block("admin2", target), { status: "ABORTED", reason: "FORBIDDEN" });
    assert.deepEqual(success(await users.admin2.client.from("nfc_security_blocks").select("id")), []);
  } finally {
    sql(`insert into public.user_global_roles(user_id,role) values ('${users.admin2.id}','ADMIN_ADSCOM');`);
  }
  assert.equal(openBlocks(target), 0); assert.equal(state(target), "PREPARED|0");
  console.log("PASS bloqueios: CLIENTE A/B/multi/sem vínculo, anônimo e ADMIN revogado negados; sem DML direto; motivos só para ADMIN");

  // 10. Isolamento: corpo e wrapper recusam transação mais fraca que SERIALIZABLE (55000).
  for (const call of [`nfc_private.block_plate('${target}','iso-body','${reason}')`, `public.nfc_block_plate('${target}','iso-wrap','${reason}')`,
    `public.nfc_unblock_plate('${P2}','${openBlockId(P2)}','iso-ubk','${reason}')`]) {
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
  assert.equal(openBlocks(target), 0);
  console.log("PASS bloqueios: READ COMMITTED recusado (55000) nos corpos e wrappers");
}
