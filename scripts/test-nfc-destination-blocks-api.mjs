// Chamado apenas pelo harness local (test-rls-api.mjs): JWTs reais do Auth local, PostgREST local,
// psql local e o proprio modulo de servidor. Sem env, credenciais ou destino proprios.
// Fixtures em A/B do harness; a limpeza global remove bloqueios, transicoes, revisoes e placas.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { configurePlateDirect, isHttpsDestination, newIdempotencyKey } from "../src/lib/nfc/plate-configuration.ts";
import { activatePlate, newActivationKey } from "../src/lib/nfc/plate-lifecycle.ts";
import { blockDestination, newDestinationBlockKey, newDestinationUnblockKey, unblockDestination } from "../src/lib/nfc/plate-blocks.ts";

const container = "supabase_db_adscom-dashboard";
const reason = "Phishing denunciado no destino";

function heldTransaction(userId, call, seconds = 2) {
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

// F3: o MESMO conjunto de URLs avaliado pelo validador TypeScript e pelo do PostgreSQL.
function differentialCases() {
  const hex = (n) => n.toString(16).toUpperCase().padStart(2, "0");
  const cases = [];
  for (let n = 0; n < 256; n++) {
    for (const code of [hex(n), hex(n).toLowerCase()]) {
      cases.push(`https://shop.example.com/a%${code}b`, `https://shop.example.com/a?q=%${code}`, `https://shop.example.com/%${code}`);
    }
  }
  cases.push("https://shop.example.com/a", "https://shop.example.com/b?ref=nfc", "https://b.example.org/", "https://a-b.example.com.br/x%20y",
    "http://shop.example.com/a", "https://localhost/", "https://10.0.0.1/", "https://shop.example.com:8443/", "https://shop.example.com/#x",
    "https://Shop.example.com/", "https://shop.example.com", "https://xn--bcher-kva.example/", "https://shop example.com/", "https://shop.example.com/%2F",
    "https://shop.example.com/a/../b", "https://user@shop.example.com/", "https://example/", "https://shop.example.c0m/", "https://shop.internal.example/x",
    "https://shop.example.com/%e2%82%ac", "https://shop.example.com/a\\b", "javascript:alert(1)", `https://shop.example.com/${"a".repeat(2048)}`,
    `https://shop.example.com/${"a".repeat(2024)}`, "https://shop.example.com/%2E%2E/x", "https://shop.example.com/%C3%A9", "https://shop.example.com/a?x=%3D%26",
    `https://shop.example.com/${String.fromCodePoint(0xe9)}`, "https://shop.example.com/a\nb", "https://shop.example.com/menu/",
    // H8 (incremento 7): sufixo final reservado recusado; rotulos intermediarios permitidos.
    "https://loja.test/", "https://a.example/", "https://x.alt/", "https://1.0.0.127.in-addr.arpa/", "https://test.loja.com.br/",
    "https://example.com/", "https://alt.example.org/", "https://arpa.shop.com/", "https://mytest.com.br/x", "https://loja.testes/");
  return cases;
}

export async function testNfcDestinationBlocks({ users, orgA, orgB, anonymous, sql }) {
  const admin = users.admin.client;
  const success = (result) => {
    assert.equal(result.error?.code ?? null, null, "Operacao autorizada falhou");
    return result.data;
  };
  const denied = (result) => assert.equal(result.error?.code, "42501", "Esperado bloqueio de acesso");

  // ===== F3: teste diferencial TypeScript x PostgreSQL =====
  const cases = differentialCases();
  const values = cases.map((value, index) => `(${index},$u$${value}$u$)`).join(",\n");
  const rows = sql(`select n || '|' || nfc_private.is_https_destination(u) from (values ${values}) t(n,u) order by n;`).trim().split("\n");
  assert.equal(rows.length, cases.length);
  // Booleano concatenado em texto vira "true"/"false"; qualquer outro valor (ex.: nulo) falha.
  assert.ok(rows.every(row => /^\d+\|(true|false)$/.test(row)), "Saída SQL inesperada");
  const mismatches = rows.map(row => row.split("|")).filter(([n, verdict]) => (verdict === "true") !== isHttpsDestination(cases[Number(n)]));
  assert.ok(rows.some(row => row.endsWith("|true")) && rows.some(row => row.endsWith("|false")), "Os dois resultados ocorrem");
  assert.deepEqual(mismatches.map(([n]) => cases[Number(n)].slice(0, 60)), [], "Contratos divergentes");
  assert.equal(sql(`select nfc_private.is_https_destination(null) is not true;`).trim(), "t");
  assert.equal(isHttpsDestination(null), false);
  console.log(`PASS destinos: F3/H8 diferencial TypeScript x PostgreSQL idêntico em ${cases.length} URLs (256 codificações, sufixos reservados e rótulos intermediários)`);

  const insertPlate = (organizationId, status) => sql(`insert into public.nfc_plates(organization_id,public_code,status,created_by)
    values ('${organizationId}','${randomBytes(16).toString("base64url")}','${status}','${users.admin.id}') returning id;`).trim().split("\n")[0];
  const configured = async (organizationId, status, destinationUrl) => {
    const id = insertPlate(organizationId, status);
    const result = await configurePlateDirect(admin, { plateId: id, baseRevision: 0, idempotencyKey: newIdempotencyKey(), destinationUrl });
    assert.equal(result.status, "CONFIRMED", JSON.stringify(result));
    return id;
  };
  const block = (user, organizationId, destinationUrl, idempotencyKey = newDestinationBlockKey(), why = reason) =>
    blockDestination(users[user].client, { organizationId, destinationUrl, idempotencyKey, reason: why });
  const unblock = (user, organizationId, expectedBlockId, idempotencyKey = newDestinationUnblockKey(), why = "Analise concluida sem risco") =>
    unblockDestination(users[user].client, { organizationId, expectedBlockId, idempotencyKey, reason: why });
  const publish = (user, plateId, baseRevision, destinationUrl) =>
    configurePlateDirect(users[user].client, { plateId, baseRevision, idempotencyKey: newIdempotencyKey(), destinationUrl });
  const activate = (user, plateId, expectedStatus, base) =>
    activatePlate(users[user].client, { plateId, expectedStatus, baseConfigurationRevision: base, idempotencyKey: newActivationKey() });
  const openFor = (organizationId, url) => sql(`select coalesce(string_agg(id::text||'|'||affected_plates_at_apply, ','),'') from public.nfc_security_blocks
    where organization_id='${organizationId}' and target_type='DESTINATION' and destination_url='${url}' and released_at is null;`).trim();
  const plateRow = (id) => sql(`select p.status||'|'||p.lifecycle_revision||'|'||p.configuration_revision||'|'||c.destination_url
    from public.nfc_plates p join public.nfc_plate_configurations c on c.id=p.current_configuration_id where p.id='${id}';`).trim();
  const waitForHolder = async () => {
    for (let attempt = 0; attempt < 40; attempt++) {
      if (sql(`select count(*) from pg_stat_activity where pid <> pg_backend_pid() and state = 'active' and query like '%pg_sleep(%';`).trim() === "1") return;
      await delay(100);
    }
    assert.fail("Sessão que segura a transação não iniciou");
  };
  const race = async (held, viaApi) => {
    const holder = heldTransaction(users.admin2.id, held);
    await waitForHolder();
    const api = await viaApi();
    return { held: await holder, api };
  };
  const timed = async (promise) => { const t = Date.now(); const result = await promise; return { result, ms: Date.now() - t }; };

  // ===== Bloqueio, idempotência, impacto, isolamento e F5 =====
  const X = "https://phish.example.com/login";
  const D1 = await configured(orgA, "PREPARED", X), D2 = await configured(orgA, "ACTIVE", X), D3 = await configured(orgA, "INACTIVE", X);
  const DB = await configured(orgB, "PREPARED", X), D5 = await configured(orgA, "ACTIVE", "https://ok.example.com/");
  const key1 = newDestinationBlockKey();
  const first = await block("admin", orgA, X, key1);
  assert.equal(first.status, "CONFIRMED"); assert.equal(first.affectedPlatesAtApply, 3, "Somente as três placas de A");
  assert.deepEqual(await block("admin", orgA, X, key1), { ...first, outcome: "IDEMPOTENT_REPLAY" });
  assert.equal(success(await admin.rpc("nfc_block_destination", { organization_id: orgA, destination_url: X, idempotency_key: key1, reason: "  Phishing denunciado\nno destino " })).outcome,
    "IDEMPOTENT_REPLAY", "Motivo normalizado igual: replay");
  assert.deepEqual(await block("admin", orgA, X, key1, "Outro motivo informado"), { status: "ABORTED", reason: "IDEMPOTENCY_CONFLICT" });
  assert.deepEqual(await block("admin", orgA, "https://phish.example.com/other", key1), { status: "ABORTED", reason: "IDEMPOTENCY_CONFLICT" });
  assert.deepEqual(await block("admin2", orgA, X, key1), { status: "ABORTED", reason: "IDEMPOTENCY_CONFLICT" });
  const dup = await timed(block("admin2", orgA, X));
  assert.deepEqual(dup.result, { status: "ABORTED", reason: "STALE_BLOCK" }); assert.ok(dup.ms < 3000);
  assert.equal((await admin.rpc("nfc_block_destination", { organization_id: orgA, destination_url: "https://phish.example.com/%6Cogin", idempotency_key: newDestinationBlockKey(), reason })).error?.code, "22023");
  assert.equal((await admin.rpc("nfc_block_destination", { organization_id: "29000000-0000-4000-8000-000000000099", destination_url: X, idempotency_key: newDestinationBlockKey(), reason })).error?.code, "42501");
  const refusedActivation = await timed(activate("admin", D1, "PREPARED", 1));
  assert.deepEqual(refusedActivation.result, { status: "ABORTED", reason: "BLOCKED" }); assert.ok(refusedActivation.ms < 3000, "PT423 imediato");
  assert.deepEqual(await activate("admin", D3, "INACTIVE", 1), { status: "ABORTED", reason: "BLOCKED" });
  assert.deepEqual(await publish("a", D5, 1, X), { status: "ABORTED", reason: "DESTINATION_BLOCKED" }, "F5: CLIENTE não publica destino bloqueado");
  assert.equal((await users.a.client.rpc("nfc_configure_plate_direct", { plate_id: D5, base_revision: 1, idempotency_key: newIdempotencyKey(), destination_url: X })).error?.code, "PT423",
    "F5: mesmo por chamada direta à RPC");
  assert.equal((await publish("a", D5, 1, "https://ok.example.com/novo")).status, "CONFIRMED", "CLIENTE publica destino permitido");
  assert.equal((await activate("admin", DB, "PREPARED", 1)).status, "CONFIRMED", "Placa de B com a mesma URL não é afetada");
  assert.equal(plateRow(D1), `PREPARED|0|1|${X}`); assert.equal(plateRow(D2), `ACTIVE|0|1|${X}`); assert.equal(plateRow(D3), `INACTIVE|0|1|${X}`);
  console.log("PASS destinos: bloqueio com impacto 3, replay/23505 por motivo/URL/ADMIN, PT409, PT423 na ativação/reativação e na publicação (F5), B isolada");

  // CLIENTE/sem vínculo/anônimo/ADMIN revogado: sem acesso a bloqueios, motivos, autoria ou chaves.
  for (const user of ["a", "b", "multi", "none"]) {
    assert.deepEqual(await block(user, orgA, "https://phish.example.com/z"), { status: "ABORTED", reason: "FORBIDDEN" }, user);
    assert.deepEqual(await unblock(user, orgA, first.blockId), { status: "ABORTED", reason: "FORBIDDEN" }, user);
    assert.deepEqual(success(await users[user].client.from("nfc_security_blocks").select("id, applied_reason, applied_by, apply_idempotency_key, destination_url")), [], user);
  }
  denied(await anonymous.rpc("nfc_block_destination", { organization_id: orgA, destination_url: X, idempotency_key: newDestinationBlockKey(), reason }));
  denied(await anonymous.from("nfc_security_blocks").select("id"));
  denied(await admin.from("nfc_security_blocks").update({ destination_url: "https://other.example.com/" }).eq("id", first.blockId));
  denied(await admin.from("nfc_security_blocks").insert({ organization_id: orgA, target_type: "DESTINATION", destination_url: "https://q.example.com/", affected_plates_at_apply: 0,
    applied_reason: reason, applied_by: users.admin.id, apply_idempotency_key: newDestinationBlockKey(), apply_request_hash: "a".repeat(64) }));
  sql(`delete from public.user_global_roles where user_id='${users.admin2.id}' and role='ADMIN_ADSCOM';`);
  try {
    assert.deepEqual(await block("admin2", orgA, "https://phish.example.com/z"), { status: "ABORTED", reason: "FORBIDDEN" });
  } finally {
    sql(`insert into public.user_global_roles(user_id,role) values ('${users.admin2.id}','ADMIN_ADSCOM');`);
  }
  console.log("PASS destinos: CLIENTE A/B/multi/sem vínculo, anônimo e ADMIN revogado negados; sem DML direto; motivos só para ADMIN");

  // Desbloqueio exato; contagem histórica preservada após mudanças de destino.
  assert.deepEqual(await unblock("admin", orgB, first.blockId), { status: "ABORTED", reason: "STALE_BLOCK" }, "Episódio de outra organização");
  const ukey = newDestinationUnblockKey();
  const released = await unblock("admin", orgA, first.blockId, ukey);
  assert.equal(released.status, "CONFIRMED"); assert.equal(released.released, true);
  assert.deepEqual(await unblock("admin", orgA, first.blockId, ukey), { ...released, outcome: "IDEMPOTENT_REPLAY" });
  assert.deepEqual(await unblock("admin", orgA, first.blockId, ukey, "Motivo diferente de remocao"), { status: "ABORTED", reason: "IDEMPOTENCY_CONFLICT" });
  assert.deepEqual(await unblock("admin", orgA, first.blockId), { status: "ABORTED", reason: "STALE_BLOCK" });
  assert.equal(plateRow(D1).split("|")[0], "PREPARED", "Desbloquear não ativa");
  const second = await block("admin", orgA, X);
  assert.equal(second.affectedPlatesAtApply, 3);
  assert.equal((await publish("admin", D2, 1, "https://ok.example.com/d2")).status, "CONFIRMED", "Sair do destino bloqueado é permitido");
  assert.equal(openFor(orgA, X), `${second.blockId}|3`, "Contagem histórica preservada (3) após D2 mudar de destino");
  console.log("PASS destinos: desbloqueio do episódio exato, replay/23505, sem ativação; contagem histórica preservada");

  // Bloqueio entre revisão e confirmação: ADMIN A revisa (lê estado e revisão), ADMIN B bloqueia, A confirma.
  const RV = "https://review.example.com/r";
  const R1 = await configured(orgA, "PREPARED", RV);
  const reviewed = success(await admin.from("nfc_plates").select("status, configuration_revision").eq("id", R1).single());
  assert.deepEqual(reviewed, { status: "PREPARED", configuration_revision: 1 }, "Revisão de A: destino permitido");
  const byB = await block("admin2", orgA, RV);
  assert.equal(byB.status, "CONFIRMED");
  assert.deepEqual(await activate("admin", R1, reviewed.status, reviewed.configuration_revision), { status: "ABORTED", reason: "BLOCKED" }, "PT423 na confirmação de A");
  assert.equal(plateRow(R1), `PREPARED|0|1|${RV}`, "Estado preservado");
  assert.equal(sql(`select count(*) from public.nfc_plate_status_transitions where plate_id='${R1}';`).trim(), "0", "Nenhuma transição");
  assert.equal(openFor(orgA, RV), `${byB.blockId}|1`, "Bloqueio de B vigente");
  console.log("PASS destinos: bloqueio por ADMIN B entre a revisão e a confirmação de ADMIN A recusa a ativação (PT423) sem transição");

  // Repetição idempotente após bloqueio do destino: devolve o resultado original, nada mais muda.
  const RP = "https://replay.example.com/p";
  const R2 = await configured(orgA, "PREPARED", RP);
  const activationKey = newActivationKey();
  const original = await activatePlate(admin, { plateId: R2, expectedStatus: "PREPARED", baseConfigurationRevision: 1, idempotencyKey: activationKey });
  assert.equal(original.status, "CONFIRMED"); assert.equal(original.outcome, "COMMITTED");
  const configBefore = sql(`select id||'|'||revision||'|'||destination_url from public.nfc_plate_configurations where plate_id='${R2}' order by revision;`).trim();
  const blockAfter = await block("admin2", orgA, RP);
  assert.equal(blockAfter.affectedPlatesAtApply, 1);
  const replayed = await activatePlate(admin, { plateId: R2, expectedStatus: "PREPARED", baseConfigurationRevision: 1, idempotencyKey: activationKey });
  assert.deepEqual(replayed, { ...original, outcome: "IDEMPOTENT_REPLAY" }, "Replay devolve a transição original");
  assert.equal(sql(`select count(*) from public.nfc_plate_status_transitions where plate_id='${R2}';`).trim(), "1", "Nenhuma nova transição");
  assert.equal(plateRow(R2), `ACTIVE|1|1|${RP}`, "Estado e configuração preservados");
  assert.equal(sql(`select id||'|'||revision||'|'||destination_url from public.nfc_plate_configurations where plate_id='${R2}' order by revision;`).trim(), configBefore);
  assert.equal(openFor(orgA, RP), `${blockAfter.blockId}|1`, "Bloqueio continua vigente (nenhum desbloqueio)");
  assert.deepEqual(await activatePlate(admin, { plateId: R2, expectedStatus: "PREPARED", baseConfigurationRevision: 1, idempotencyKey: activationKey.replace(/.$/, c => c === "0" ? "1" : "0") }),
    { status: "ABORTED", reason: "STALE_STATE" }, "Chave nova: placa já ACTIVE recebe PT409 (checagem de estado precede a de destino, contrato do incremento 4)");
  assert.equal(sql(`select count(*) from public.nfc_plate_status_transitions where plate_id='${R2}';`).trim(), "1", "Chave nova também não cria transição");
  console.log("PASS destinos: replay de ativação anterior ao bloqueio devolve o resultado original sem nova transição, desbloqueio ou alteração");

  // ===== Concorrência =====
  // Dois administradores bloqueando simultaneamente a mesma URL.
  const Y = "https://race.example.com/y";
  const racers = ["admin", "admin2", "admin", "admin2", "admin", "admin2"];
  const raced = await Promise.all(racers.map(user => timed(block(user, orgA, Y))));
  assert.equal(raced.filter(r => r.result.status === "CONFIRMED").length, 1, JSON.stringify(raced));
  assert.ok(raced.filter(r => r.result.status !== "CONFIRMED").every(r => r.result.reason === "STALE_BLOCK"), JSON.stringify(raced));
  assert.ok(raced.every(r => r.ms < 5000));
  assert.equal(openFor(orgA, Y).split(",").filter(Boolean).length, 1);

  // Bloqueio segurado x publicação do mesmo destino pela API: a ordem de confirmação decide.
  const P1 = await configured(orgA, "ACTIVE", "https://ok.example.com/p1");
  const Z1 = "https://race.example.com/z1";
  const r1 = await race(`public.nfc_block_destination('${orgA}','${Z1}','${newDestinationBlockKey()}','${reason}')`, () => publish("a", P1, 1, Z1));
  const blocked1 = openFor(orgA, Z1), published1 = plateRow(P1).endsWith(Z1);
  assert.ok(blocked1 !== "" || r1.held.code !== 0);
  // Se ambos confirmaram, o bloqueio foi serializado DEPOIS e contou a placa; nunca publicação após bloqueio efetivado.
  if (blocked1 && published1) assert.equal(blocked1.split("|")[1], "1", "Bloqueio posterior conta a placa publicada");
  if (blocked1 && !published1) assert.deepEqual(r1.api, { status: "ABORTED", reason: "DESTINATION_BLOCKED" });
  assert.ok(blocked1 || published1, "Ao menos uma operação confirmou");
  const serial1 = r1.held.stderr.includes("could not serialize") ? "40001 na transação segurada" : "sem conflito";

  // Publicação segurada x bloqueio pela API.
  const P2 = await configured(orgA, "ACTIVE", "https://ok.example.com/p2");
  const Z2 = "https://race.example.com/z2";
  const r2 = await race(`public.nfc_configure_plate_direct('${P2}',1,'${newIdempotencyKey()}','${Z2}')`, () => block("admin", orgA, Z2));
  const blocked2 = openFor(orgA, Z2), published2 = plateRow(P2).endsWith(Z2);
  if (blocked2 && published2) assert.equal(blocked2.split("|")[1], "1", "Ambos confirmados: o bloqueio contou a publicação anterior");
  assert.ok(blocked2 || published2);
  const serial2 = r2.held.stderr.includes("could not serialize") ? "40001 na transação segurada" : "sem conflito";

  // Bloqueio segurado x ativação pela API, e ativação segurada x bloqueio pela API.
  const Z3 = "https://race.example.com/z3", Z4 = "https://race.example.com/z4";
  const A3 = await configured(orgA, "PREPARED", Z3), A4 = await configured(orgA, "PREPARED", Z4);
  const r3 = await race(`public.nfc_block_destination('${orgA}','${Z3}','${newDestinationBlockKey()}','${reason}')`, () => activate("admin", A3, "PREPARED", 1));
  const r4 = await race(`public.nfc_activate_plate('${A4}','PREPARED',1,'${newActivationKey()}')`, () => block("admin", orgA, Z4));
  for (const [plate, url, label] of [[A3, Z3, "bloqueio segurado"], [A4, Z4, "ativação segurada"]]) {
    const active = plateRow(plate).startsWith("ACTIVE|1"), blocked = openFor(orgA, url) !== "";
    const transitions = Number(sql(`select count(*) from public.nfc_plate_status_transitions where plate_id='${plate}';`).trim());
    assert.equal(transitions, active ? 1 : 0, `${label}: estado e histórico coerentes`);
    assert.ok(active || blocked, `${label}: ao menos uma operação confirmou`);
  }
  assert.ok(r3.api.status === "CONFIRMED" || r3.api.reason === "BLOCKED", JSON.stringify(r3.api));
  assert.ok(r4.api.status === "CONFIRMED" || r4.api.reason === "STALE_BLOCK", JSON.stringify(r4.api));

  // Desbloqueio segurado x novo bloqueio e x publicação do mesmo destino.
  const W = "https://race.example.com/w";
  const PW = await configured(orgA, "ACTIVE", "https://ok.example.com/pw");
  const bw = await block("admin", orgA, W);
  const r5 = await race(`public.nfc_unblock_destination('${orgA}','${bw.blockId}','${newDestinationUnblockKey()}','Analise concluida sem risco')`, () => block("admin", orgA, W));
  assert.equal(r5.held.code, 0, r5.held.stderr);
  assert.ok(r5.api.status === "CONFIRMED" || r5.api.reason === "STALE_BLOCK", JSON.stringify(r5.api));
  assert.ok(openFor(orgA, W).split(",").filter(Boolean).length <= 1, "Nunca dois bloqueios abertos");
  const stillOpen = openFor(orgA, W);
  if (stillOpen) {
    const r6 = await race(`public.nfc_unblock_destination('${orgA}','${stillOpen.split("|")[0]}','${newDestinationUnblockKey()}','Analise concluida sem risco')`, () => publish("a", PW, 1, W));
    assert.equal(r6.held.code, 0, r6.held.stderr);
    assert.ok(r6.api.status === "CONFIRMED" || r6.api.reason === "DESTINATION_BLOCKED", JSON.stringify(r6.api));
  }
  console.log(`PASS destinos: concorrência real — 6 bloqueios simultâneos com 1 aberto; bloqueio x publicação (${serial1}; ${serial2}); bloqueio x ativação nas duas ordens; desbloqueio concorrente — sem publicação após bloqueio efetivado nem estado inconsistente`);

  // Resposta perdida APÓS o commit: UNKNOWN; reconciliar com a MESMA chave, URL e motivo.
  const L = "https://lost.example.com/";
  const lostKey = newDestinationBlockKey();
  const lost = await blockDestination({ rpc: async (fn, args) => { await admin.rpc(fn, args); throw new Error("response lost"); } },
    { organizationId: orgA, destinationUrl: L, idempotencyKey: lostKey, reason });
  assert.deepEqual(lost, { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" });
  assert.deepEqual(await block("admin", orgA, L, lostKey, "Motivo diferente do original"), { status: "ABORTED", reason: "IDEMPOTENCY_CONFLICT" });
  const reconciled = await block("admin", orgA, L, lostKey);
  assert.equal(reconciled.outcome, "IDEMPOTENT_REPLAY");
  assert.equal(openFor(orgA, L).split(",").filter(Boolean).length, 1);
  assert.deepEqual(await block("admin", orgA, L), { status: "ABORTED", reason: "STALE_BLOCK" }, "Reconciliação manual com nova chave não duplica");
  console.log("PASS destinos: resposta perdida reconciliada pela mesma chave/URL/motivo; nova chave não duplica (reconciliação manual segura)");

  // Isolamento transacional e privilégios do futuro resolver.
  for (const call of [`public.nfc_block_destination('${orgA}','https://iso.example.com/','iso-dbk','${reason}')`,
    `public.nfc_unblock_destination('${orgA}','${second.blockId}','iso-dub','${reason}')`]) {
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
  for (const fn of ["destination_has_open_block", "configuration_destination_blocked"]) {
    assert.notEqual((await admin.rpc(fn, { target_organization: orgA, destination: X })).error, null, `${fn} não exposto pela API`);
  }
  assert.equal(sql(`select has_function_privilege('authenticated','nfc_private.destination_has_open_block(uuid,text)','EXECUTE')
    or has_function_privilege('service_role','nfc_private.destination_has_open_block(uuid,text)','EXECUTE')
    or has_column_privilege('nfc_configuration_owner','public.nfc_security_blocks','applied_reason','SELECT');`).trim(), "f");
  console.log("PASS destinos: READ COMMITTED recusado (55000); helpers do resolver/publicação fora da API e sem acesso a motivos");
}
