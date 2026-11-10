// Chamado apenas pelo harness local (test-rls-api.mjs): JWTs reais do Auth local, PostgREST
// local e o proprio modulo de servidor. Sem env, credenciais ou destino proprios.
import assert from "node:assert/strict";
import { configurePlateDirect, newIdempotencyKey } from "../src/lib/nfc/plate-configuration.ts";

const rpcName = "nfc_configure_plate_direct";

export async function testNfcPlateConfigurations({ users, orgA, orgB, anonymous, sql }) {
  const admin = users.admin.client;
  const success = (result) => {
    assert.equal(result.error?.code ?? null, null, "Operacao autorizada de configuracao falhou");
    return result.data;
  };
  const denied = (result) => assert.equal(result.error?.code, "42501", "Esperado bloqueio de configuracao");
  const configure = (user, plate, baseRevision, idempotencyKey, destinationUrl) =>
    configurePlateDirect(users[user].client, { plateId: plate, baseRevision, idempotencyKey, destinationUrl });
  const timed = async (promise) => { const t = Date.now(); const result = await promise; return { result, ms: Date.now() - t }; };

  const plates = success(await admin.from("nfc_plates")
    .select("id, organization_id, location_id, status, configuration_revision, current_configuration_id")
    .in("organization_id", [orgA, orgB]).order("created_at").order("id"));
  assert.equal(plates.length, 3);
  assert.ok(plates.every(p => p.status === "PREPARED" && p.configuration_revision === 0 && p.current_configuration_id === null));
  const [plateA1, plateA2] = plates.filter(p => p.organization_id === orgA);
  const plateB = plates.find(p => p.organization_id === orgB);

  // ADMIN: commit, replay, conflitos e nova revisao, por HTTP real.
  const k1 = newIdempotencyKey();
  const first = await configure("admin", plateA1.id, 0, k1, "https://shop.example.com/a");
  assert.equal(first.status, "CONFIRMED"); assert.equal(first.outcome, "COMMITTED"); assert.equal(first.revision, 1);
  const replay = await configure("admin", plateA1.id, 0, k1, "https://shop.example.com/a");
  assert.deepEqual(replay, { ...first, outcome: "IDEMPOTENT_REPLAY" });
  assert.deepEqual(await configure("admin", plateA1.id, 0, k1, "https://shop.example.com/b"), { status: "ABORTED", reason: "IDEMPOTENCY_CONFLICT" });
  const stale = await timed(configure("admin", plateA1.id, 0, newIdempotencyKey(), "https://shop.example.com/b"));
  assert.deepEqual(stale.result, { status: "ABORTED", reason: "REVISION_CONFLICT" });
  assert.ok(stale.ms < 3000, `PT409 respondido sem laco de retentativa (${stale.ms} ms)`);
  const second = await configure("admin", plateA1.id, 1, newIdempotencyKey(), "https://shop.example.com/b?ref=nfc");
  assert.equal(second.status, "CONFIRMED"); assert.equal(second.revision, 2);
  // Validacao do banco mesmo contornando o modulo (API direta).
  for (const destination_url of ["http://shop.example.com/", "https://localhost/", "https://shop.example.com:8443/", "https://10.0.0.1/"]) {
    const raw = await admin.rpc(rpcName, { plate_id: plateA1.id, base_revision: 2, idempotency_key: newIdempotencyKey(), destination_url });
    assert.equal(raw.error?.code, "22023", destination_url);
  }
  const current = success(await admin.from("nfc_plates").select("configuration_revision, current_configuration_id").eq("id", plateA1.id).single());
  const history = success(await admin.from("nfc_plate_configurations").select("id, revision, destination_url, location_id, created_by, mode")
    .eq("plate_id", plateA1.id).order("revision"));
  assert.deepEqual(history.map(c => c.revision), [1, 2]);
  assert.equal(current.configuration_revision, 2); assert.equal(current.current_configuration_id, history[1].id);
  assert.ok(history.every(c => c.created_by === users.admin.id && c.location_id === plateA1.location_id && c.mode === "DIRECT"));
  console.log("PASS nfc_plate_configurations: admin commit/replay/23505/PT409 imediato/nova revisao, validacao no banco, historico e ponteiro");

  // CLIENTE: somente placa ACTIVE da propria empresa (fixture: ativacao fora deste incremento).
  assert.deepEqual(await configure("a", plateA1.id, 2, newIdempotencyKey(), "https://a.example.com/"), { status: "ABORTED", reason: "FORBIDDEN" });
  sql(`update public.nfc_plates set status = 'ACTIVE' where id = '${plateA2.id}';`);
  const clientCommit = await configure("a", plateA2.id, 0, newIdempotencyKey(), "https://a.example.com/");
  assert.equal(clientCommit.status, "CONFIRMED"); assert.equal(clientCommit.revision, 1);
  assert.deepEqual(await configure("b", plateA2.id, 1, newIdempotencyKey(), "https://b.example.com/"), { status: "ABORTED", reason: "FORBIDDEN" });
  assert.deepEqual(await configure("none", plateA2.id, 1, newIdempotencyKey(), "https://n.example.com/"), { status: "ABORTED", reason: "FORBIDDEN" });
  denied(await anonymous.rpc(rpcName, { plate_id: plateA2.id, base_revision: 1, idempotency_key: newIdempotencyKey(), destination_url: "https://n.example.com/" }));
  console.log("PASS nfc_plate_configurations: CLIENTE so em placa ACTIVE propria; B, sem vinculo e anonimo negados");

  // Sem escrita direta pela API, nem para ADMIN; leitura isolada por tenant.
  for (const user of ["a", "admin"]) {
    const client = users[user].client;
    denied(await client.from("nfc_plate_configurations").insert({ organization_id: orgA, plate_id: plateA2.id, revision: 9, mode: "DIRECT",
      destination_url: "https://x.example.com/", idempotency_key: newIdempotencyKey(), request_hash: "a".repeat(64), created_by: users[user].id }));
    denied(await client.from("nfc_plate_configurations").update({ destination_url: "https://evil.example.com/" }).eq("plate_id", plateA2.id));
    denied(await client.from("nfc_plate_configurations").delete().eq("plate_id", plateA2.id));
    denied(await client.from("nfc_plates").update({ configuration_revision: 0, current_configuration_id: null }).eq("id", plateA2.id));
  }
  assert.equal(success(await users.a.client.from("nfc_plate_configurations").select("id").eq("organization_id", orgA)).length, 3);
  assert.deepEqual(success(await users.b.client.from("nfc_plate_configurations").select("id").eq("organization_id", orgA)), []);
  assert.deepEqual(success(await users.none.client.from("nfc_plate_configurations").select("id")), []);
  denied(await anonymous.from("nfc_plate_configurations").select("id"));
  console.log("PASS nfc_plate_configurations: sem INSERT/UPDATE/DELETE/ponteiro pela API; leitura A/B/sem vinculo/anonimo isolada");

  // Concorrencia real: varias requisicoes simultaneas sobre a mesma base.
  const racers = ["admin", "admin2", "admin", "admin2"];
  const raced = await Promise.all(racers.map(user => timed(configure(user, plateB.id, 0, newIdempotencyKey(), `https://race.example.com/${user}`))));
  const winners = raced.filter(r => r.result.status === "CONFIRMED");
  assert.equal(winners.length, 1, JSON.stringify(raced));
  assert.ok(raced.filter(r => r.result.status !== "CONFIRMED").every(r => r.result.status === "ABORTED" && r.result.reason === "REVISION_CONFLICT"));
  assert.ok(raced.every(r => r.ms < 5000), `respostas imediatas: ${raced.map(r => r.ms).join(",")} ms`);
  assert.equal(success(await admin.from("nfc_plate_configurations").select("id").eq("plate_id", plateB.id)).length, 1);
  console.log("PASS nfc_plate_configurations: concorrencia HTTP real com exatamente um commit e PT409 imediato para os demais");

  // Resposta perdida (cancelamento no cliente): reenviar o MESMO pedido reconcilia.
  const lostKey = newIdempotencyKey();
  const controller = new AbortController();
  const lost = await configurePlateDirect({ rpc: (fn, args) => { const p = admin.rpc(fn, args).abortSignal(controller.signal); controller.abort(); return p; } },
    { plateId: plateB.id, baseRevision: 1, idempotencyKey: lostKey, destinationUrl: "https://lost.example.com/" });
  assert.ok(lost.status === "UNKNOWN" || lost.status === "CONFIRMED", JSON.stringify(lost));
  const reconciled = await configure("admin", plateB.id, 1, lostKey, "https://lost.example.com/");
  assert.equal(reconciled.status, "CONFIRMED"); assert.equal(reconciled.revision, 2);
  const again = await configure("admin", plateB.id, 1, lostKey, "https://lost.example.com/");
  assert.equal(again.outcome, "IDEMPOTENT_REPLAY");
  assert.equal(success(await admin.from("nfc_plate_configurations").select("id").eq("plate_id", plateB.id)).length, 2);
  console.log(`PASS nfc_plate_configurations: resposta perdida (${lost.status}) reconciliada pela mesma chave, sem revisao duplicada`);
  return { plateA2 };
}
