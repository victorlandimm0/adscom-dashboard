// Somente fixtures do harness local; nenhuma URL/credencial remota é aceita aqui.
// Resolver público /p/[code] via HTTP real (next start), com o executor dedicado no Supabase local.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { configurePlateDirect, newIdempotencyKey } from "../src/lib/nfc/plate-configuration.ts";
import { blockDestination, blockPlate, newBlockKey, newDestinationBlockKey, newDestinationUnblockKey, newUnblockKey, unblockDestination, unblockPlate } from "../src/lib/nfc/plate-blocks.ts";

const container = "supabase_db_adscom-dashboard";
const reason = "Uso indevido detectado no teste";

function heldTransaction(sqlText, seconds = 2) {
  return new Promise((resolve) => {
    const child = spawn("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"],
      { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("close", (code) => resolve({ code, stderr }));
    child.stdin.end(`begin;\n${sqlText}\nselect pg_sleep(${seconds});\ncommit;`);
  });
}

export async function testPublicResolverHttp({ users, orgA, orgB, sql, login, origin, env, executorUrl }) {
  const organizations = `'${orgA}','${orgB}'`;
  const get = (path, init = {}) => fetch(`${origin}${path}`, { redirect: "manual", signal: AbortSignal.timeout(10000), ...init });
  const insertPlate = (organizationId, status) => {
    const publicCode = randomBytes(16).toString("base64url");
    const id = sql(`insert into public.nfc_plates(organization_id,public_code,status,created_by) values ('${organizationId}','${publicCode}','${status}','${users.admin.id}') returning id;`).trim().split("\n")[0];
    return { id, code: publicCode };
  };
  const publish = async (plateId, baseRevision, destinationUrl) => {
    const result = await configurePlateDirect(users.admin.client, { plateId, baseRevision, idempotencyKey: newIdempotencyKey(), destinationUrl });
    assert.equal(result.status, "CONFIRMED", JSON.stringify(result));
  };
  const common = { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow", "x-content-type-options": "nosniff" };
  const expectHeaders = (response, label) => {
    for (const [name, value] of Object.entries(common)) assert.equal(response.headers.get(name), value, `${label}: ${name}`);
    assert.equal(response.headers.get("set-cookie"), null, `${label}: sem cookies`);
  };
  const expectRedirect = async (path, url, label) => {
    const response = await get(path);
    assert.equal(response.status, 302, label);
    assert.equal(response.headers.get("location"), url, label);
    expectHeaders(response, label);
    assert.equal(await response.text(), "", label);
  };
  let neutral = null;
  const expectNeutral = async (path, label) => {
    const response = await get(path);
    assert.equal(response.status, 404, label);
    expectHeaders(response, label);
    assert.equal(response.headers.get("location"), null, label);
    assert.match(response.headers.get("content-security-policy") ?? "", /^default-src 'none'/, label);
    const body = await response.text();
    neutral ??= body;
    assert.equal(body, neutral, `${label}: corpo idêntico`);
    return body;
  };

  try {
    const X = `https://no-dns-${randomUUID()}.example.com/menu?origem=nfc`;
    const valid = insertPlate(orgA, "ACTIVE");
    await publish(valid.id, 0, X);
    const prepared = insertPlate(orgA, "PREPARED"); await publish(prepared.id, 0, "https://shop.example.com/p");
    const inactive = insertPlate(orgA, "INACTIVE"); await publish(inactive.id, 0, "https://shop.example.com/i");
    const empty = insertPlate(orgA, "ACTIVE");
    const shared = "https://shop.example.com/shared";
    const sharedA = insertPlate(orgA, "ACTIVE"); await publish(sharedA.id, 0, shared);
    const sharedB = insertPlate(orgB, "ACTIVE"); await publish(sharedB.id, 0, shared);

    // Destino válido, cabeçalhos, HEAD, parâmetros ignorados, sem fetch/DNS do destino (domínio inexistente responde rápido).
    const started = Date.now();
    await expectRedirect(`/p/${valid.code}`, X, "Destino válido");
    assert.ok(Date.now() - started < 3000, "Sem consulta ao destino externo");
    const head = await get(`/p/${valid.code}`, { method: "HEAD" });
    assert.equal(head.status, 302); assert.equal(head.headers.get("location"), X); expectHeaders(head, "HEAD");
    await expectRedirect(`/p/${valid.code}?to=https://evil.example.com/&url=https://evil.example.com/`, X, "Query string ignorada");
    const admin = await login(users.admin);
    const withCookies = await admin.request(`/p/${valid.code}`);
    assert.equal(withCookies.response.status, 302);
    assert.equal(withCookies.response.headers.get("location"), X);
    assert.equal(withCookies.response.headers.get("set-cookie"), null, "Sem cookies mesmo com sessão administrativa");
    console.log("PASS resolver HTTP: 302 com destino exato, cabeçalhos de segurança, HEAD, query ignorada, sem cookies e sem consulta ao destino");

    // Respostas neutras idênticas.
    for (const [label, path] of [["inexistente", "/p/zzzzzzzzzzzzzzzzzzzzzQ"], ["malformado curto", "/p/abc"], ["malformado longo", `/p/${valid.code}A`],
      ["malformado último caractere", `/p/${valid.code.slice(0, 21)}B`], ["codificado", `/p/${valid.code.slice(0, 20)}%2F${valid.code.slice(-1)}`],
      ["unicode", `/p/${encodeURIComponent("plac" + String.fromCodePoint(0xe1) + "aaaaaaaaaaaaaaaaaQ")}`],
      ["PREPARED", `/p/${prepared.code}`], ["INACTIVE", `/p/${inactive.code}`], ["ACTIVE sem configuração", `/p/${empty.code}`]]) {
      await expectNeutral(path, label);
    }
    // GET e HEAD: mesmo status e os MESMOS cabeçalhos, exceto os de transferência/conexão que o framework
    // controla (Next 16.4.6 omite Content-Length e usa Transfer-Encoding no GET). HEAD nunca tem corpo.
    const framing = new Set(["content-length", "transfer-encoding", "date", "connection", "keep-alive"]);
    const comparable = (response) => [...response.headers].filter(([name]) => !framing.has(name))
      .map(([name, value]) => [name, value.replace(/'nonce-[A-Za-z0-9+/=]+'/g, "'nonce-N'")]).sort(([a], [b]) => a.localeCompare(b));
    for (const path of [`/p/${prepared.code}`, `/p/${valid.code}`]) {
      // Sem compressão nas duas requisições: compara de igual para igual (o Next comprime o GET com gzip).
      const identity = { "Accept-Encoding": "identity" };
      const [getResponse, headResponse] = [await get(path, { headers: identity }), await get(path, { method: "HEAD", headers: identity })];
      assert.equal(headResponse.status, getResponse.status, `${path}: mesmo status`);
      assert.deepEqual(comparable(headResponse), comparable(getResponse), `${path}: mesmos cabeçalhos`);
      assert.equal(await headResponse.text(), "", `${path}: HEAD sem corpo`);
      await getResponse.text();
    }
    const headNeutral = await get(`/p/${prepared.code}`, { method: "HEAD" });
    assert.equal(headNeutral.status, 404);
    expectHeaders(headNeutral, "HEAD neutro");
    assert.match(headNeutral.headers.get("content-security-policy") ?? "", /^default-src 'none'/);
    assert.ok(!neutral.includes(prepared.code) && !/PREPARED|INACTIVE|bloque/i.test(neutral), "Página neutra sem dados internos");
    console.log("PASS resolver HTTP: 404 neutro idêntico para inexistente, malformado, PREPARED, INACTIVE e sem configuração; HEAD coerente");

    // Mudança de destino e bloqueios com efeito na requisição seguinte.
    const Y = "https://shop.example.com/novo-destino";
    await publish(valid.id, 1, Y);
    await expectRedirect(`/p/${valid.code}`, Y, "Destino alterado");
    const plateBlock = await blockPlate(users.admin.client, { plateId: valid.id, idempotencyKey: newBlockKey(), reason });
    assert.equal(plateBlock.status, "CONFIRMED");
    await expectNeutral(`/p/${valid.code}`, "Placa bloqueada");
    assert.equal((await unblockPlate(users.admin.client, { plateId: valid.id, expectedBlockId: plateBlock.blockId, idempotencyKey: newUnblockKey(), reason })).status, "CONFIRMED");
    await expectRedirect(`/p/${valid.code}`, Y, "Placa desbloqueada");
    const destinationBlock = await blockDestination(users.admin.client, { organizationId: orgA, destinationUrl: shared, idempotencyKey: newDestinationBlockKey(), reason });
    assert.equal(destinationBlock.status, "CONFIRMED");
    await expectNeutral(`/p/${sharedA.code}`, "Destino bloqueado na organização");
    await expectRedirect(`/p/${sharedB.code}`, shared, "Mesma URL em outra organização não é afetada");
    assert.equal((await unblockDestination(users.admin.client, { organizationId: orgA, expectedBlockId: destinationBlock.blockId, idempotencyKey: newDestinationUnblockKey(), reason })).status, "CONFIRMED");
    await expectRedirect(`/p/${sharedA.code}`, shared, "Destino desbloqueado");
    console.log("PASS resolver HTTP: troca de destino, bloqueio e desbloqueio (placa e destino) com efeito imediato; isolamento por organização");

    // H7: host público fictício (somente local) — destino apontando para ele fica indisponível.
    const loop = insertPlate(orgA, "ACTIVE");
    await publish(loop.id, 0, `https://nfc-resolver.example.org/p/${valid.code}`);
    await expectRedirect(`/p/${loop.code}`, `https://nfc-resolver.example.org/p/${valid.code}`, "Sem host público configurado");
    sql(`insert into nfc_private.public_hosts(host) values ('nfc-resolver.example.org');`);
    try {
      await expectNeutral(`/p/${loop.code}`, "Destino no host público configurado");
      await expectRedirect(`/p/${valid.code}`, Y, "Outros destinos não afetados");
    } finally {
      sql(`delete from nfc_private.public_hosts where host = 'nfc-resolver.example.org';`);
    }
    await expectRedirect(`/p/${loop.code}`, `https://nfc-resolver.example.org/p/${valid.code}`, "Host removido");
    console.log("PASS resolver HTTP: host público fictício torna o destino indisponível somente enquanto configurado");

    // Concorrência: bloqueio e troca de destino ainda não confirmados não afetam; após o commit, a requisição seguinte reflete.
    const held = heldTransaction(`insert into public.nfc_security_blocks(organization_id,target_type,plate_id,applied_reason,applied_by,apply_idempotency_key,apply_request_hash)
      values ('${orgA}','PLATE','${valid.id}','${reason}','${users.admin.id}','${newBlockKey()}',repeat('a',64));`);
    await delay(700);
    const during = Date.now();
    await expectRedirect(`/p/${valid.code}`, Y, "Bloqueio não confirmado ainda não vale");
    assert.ok(Date.now() - during < 1500, "Leitura não espera a transação em andamento");
    assert.equal((await held).code, 0);
    await expectNeutral(`/p/${valid.code}`, "Bloqueio confirmado vale na requisição seguinte");
    console.log("PASS resolver HTTP: concorrência — alterações em andamento não bloqueiam nem vazam; confirmadas valem na requisição seguinte");

    // Infraestrutura: 503 com Retry-After para configuração ausente, credencial errada, credencial privilegiada e pool/papel esgotado.
    const port = 3107;
    const altOrigin = `http://127.0.0.1:${port}`;
    const withServer = async (extraEnv, fn) => {
      const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)],
        { env: { ...env, ...extraEnv }, stdio: "ignore", windowsHide: true });
      try {
        let ready = false;
        for (let attempt = 0; attempt < 60 && !ready; attempt++) {
          try { ready = (await fetch(`${altOrigin}/login`, { signal: AbortSignal.timeout(1000) })).ok; } catch { await delay(250); }
        }
        assert.ok(ready, "Servidor alternativo indisponível");
        await fn();
      } finally {
        const stopped = once(server, "exit");
        server.kill();
        await stopped;
      }
    };
    const expect503 = async (label) => {
      const response = await fetch(`${altOrigin}/p/${sharedB.code}`, { redirect: "manual", signal: AbortSignal.timeout(10000) });
      assert.equal(response.status, 503, label);
      assert.equal(response.headers.get("retry-after"), "30", label);
      assert.equal(response.headers.get("location"), null, label);
      expectHeaders(response, label);
      const body = await response.text();
      assert.ok(!/nfc_resolver|postgres|password|ECONN|53300|57014/i.test(body), `${label}: sem detalhes internos`);
    };
    await withServer({ NFC_RESOLVER_DATABASE_URL: "" }, () => expect503("Sem configuração do executor"));
    await withServer({ NFC_RESOLVER_DATABASE_URL: executorUrl.replace(/:([^:@/]+)@/, ":senha-errada@") }, () => expect503("Credencial errada"));
    await withServer({ NFC_RESOLVER_DATABASE_URL: "postgresql://postgres:postgres@127.0.0.1:54322/postgres" }, () => expect503("Credencial privilegiada recusada"));
    await withServer({}, async () => {
      const holders = [];
      try {
        // Ocupa todas as vagas restantes do papel (o servidor principal pode manter conexões ociosas no pool).
        let refused = false;
        for (let i = 0; i < 6 && !refused; i++) {
          const c = new pg.Client({ connectionString: executorUrl });
          try { await c.connect(); holders.push(c); } catch (error) { assert.equal(error.code, "53300"); refused = true; }
        }
        assert.ok(refused, "Limite de conexões do papel atingido");
        await expect503("CONNECTION LIMIT do papel esgotado");
      } finally {
        await Promise.all(holders.map(c => c.end().catch(() => {})));
      }
      const recovered = await fetch(`${altOrigin}/p/${sharedB.code}`, { redirect: "manual" });
      assert.equal(recovered.status, 302, "Recupera após liberar conexões");
    });
    console.log("PASS resolver HTTP: 503 com Retry-After sem detalhes para executor ausente, senha errada, credencial privilegiada e limite de conexões; recuperação imediata");
  } finally {
    sql(`begin;
      delete from nfc_private.public_hosts where host = 'nfc-resolver.example.org';
      alter table public.nfc_security_blocks disable trigger nfc_security_blocks_guard;
      delete from public.nfc_security_blocks where organization_id in (${organizations});
      alter table public.nfc_security_blocks enable trigger nfc_security_blocks_guard;
      alter table public.nfc_plate_configurations disable trigger nfc_plate_configurations_immutable;
      update public.nfc_plates set current_configuration_id = null, configuration_revision = 0 where organization_id in (${organizations});
      delete from public.nfc_plate_configurations where organization_id in (${organizations});
      alter table public.nfc_plate_configurations enable trigger nfc_plate_configurations_immutable;
      delete from public.nfc_plates where organization_id in (${organizations});
      commit;`);
    assert.equal(sql(`select count(*) from public.nfc_plates where organization_id in (${organizations});`).trim(), "0");
    assert.equal(sql(`select count(*) from nfc_private.public_hosts;`).trim(), "0", "Hosts públicos voltam a ficar vazios");
    console.log("Fixtures do resolver (HTTP) removidas do banco local.");
  }
}
