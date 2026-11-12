// Chamado apenas pelo harness local (test-rls-api.mjs). Conexao REAL como nfc_resolver_executor, com
// senha temporaria gerada por execucao (somente Supabase local). Prova privilegios minimos e limites (H6).
import assert from "node:assert/strict";
import pg from "pg";
import { setTimeout as delay } from "node:timers/promises";

export async function testNfcPublicResolverDb({ executorUrl, anonymous }) {
  const connect = async () => {
    const client = new pg.Client({ connectionString: executorUrl });
    await client.connect();
    return client;
  };
  const failure = async (client, text) => {
    try {
      await client.query(text);
    } catch (error) {
      return error.code;
    }
    return "OK";
  };

  const client = await connect();
  try {
    const session = (await client.query("select current_user as user_name, current_setting('statement_timeout') as statement, " +
      "current_setting('idle_in_transaction_session_timeout') as idle, current_setting('default_transaction_read_only') as readonly")).rows[0];
    assert.deepEqual(session, { user_name: "nfc_resolver_executor", statement: "1s", idle: "5s", readonly: "on" });
    assert.deepEqual((await client.query("select nfc_private.resolve_plate($1) as decision", ["zzzzzzzzzzzzzzzzzzzzzQ"])).rows[0].decision, { kind: "UNAVAILABLE" });
    for (const [label, text] of [
      ["SELECT placas", "select public_code from public.nfc_plates limit 1"],
      ["SELECT configuracoes", "select destination_url from public.nfc_plate_configurations limit 1"],
      ["SELECT bloqueios", "select applied_reason from public.nfc_security_blocks limit 1"],
      ["SELECT organizacoes", "select name from public.organizations limit 1"],
      ["SELECT hosts", "select host from nfc_private.public_hosts"],
      ["validador", "select nfc_private.is_https_destination('https://a.example.com/')"],
      ["helper admin", "select nfc_private.plate_has_open_block('00000000-0000-4000-8000-000000000000')"],
      ["ativacao", "select public.nfc_activate_plate('00000000-0000-4000-8000-000000000000','PREPARED',0,'x-1')"],
      ["publicacao", "select public.nfc_configure_plate_direct('00000000-0000-4000-8000-000000000000',0,'x-2','https://a.example.com/')"],
      ["SET ROLE", "set role postgres"],
    ]) {
      assert.equal(await failure(client, text), "42501", label);
    }
    // Escrita: transacao somente leitura por padrao (25006) e, mesmo forcando, sem privilegio (42501).
    assert.equal(await failure(client, "insert into nfc_private.public_hosts(host) values ('x.example.com')"), "25006", "Somente leitura");
    assert.ok(["42501", "25006"].includes(await failure(client, "update public.nfc_plates set status = 'INACTIVE'")), "Sem escrita");
    // statement_timeout (1s): consulta longa cancelada.
    const started = Date.now();
    assert.equal(await failure(client, "select pg_sleep(3)"), "57014", "statement_timeout");
    assert.ok(Date.now() - started < 2500, "Cancelada em cerca de 1s");
  } finally {
    await client.end();
  }
  console.log("PASS resolver: conexão real do executor — somente resolve_plate, sem SELECT/EXECUTE administrativo/escrita/SET ROLE; read-only e statement_timeout 1s");

  // idle_in_transaction_session_timeout (5s): a sessão ociosa em transação é encerrada pelo servidor.
  const idle = await connect();
  idle.on("error", () => { /* encerramento esperado pelo servidor */ });
  await idle.query("begin");
  await delay(6000);
  assert.notEqual(await failure(idle, "select 1"), "OK", "Sessão ociosa em transação encerrada");
  await idle.end().catch(() => {});

  // CONNECTION LIMIT 5: a sexta conexão simultânea é recusada.
  const held = [];
  try {
    for (let i = 0; i < 5; i++) held.push(await connect());
    let sixth = "OK";
    try {
      await (await connect()).end();
    } catch (error) {
      sixth = error.code;
    }
    assert.equal(sixth, "53300", "Sexta conexão recusada (too many connections for role)");
  } finally {
    await Promise.all(held.map(c => c.end().catch(() => {})));
  }
  console.log("PASS resolver: idle_in_transaction 5s encerra sessão; CONNECTION LIMIT 5 recusa a sexta conexão");

  // Data API (PostgREST): o resolver não é exposto a anon (schema privado fora da API, sem wrapper público).
  for (const fn of ["resolve_plate", "nfc_resolve_plate"]) {
    assert.notEqual((await anonymous.rpc(fn, { code: "zzzzzzzzzzzzzzzzzzzzzQ" })).error, null, `${fn} não exposto`);
  }
  console.log("PASS resolver: resolve_plate inacessível pela Data API (anon)");
}
