// Chamado apenas pelo harness local (test-rls-api.mjs). Identidade do menu, M1.6: gravador tecnico restrito pela API REAL
// do Storage e do PostgREST (JWTs de usuarios comuns, chave publica; nenhuma service_role). Cobre permissoes, tentativas
// de escalada, falhas de registro, concorrencia (registro x registro e registro x exclusao do orfao) e objetos orfaos.
// O gravador desta execucao e proprio do teste (senha aleatoria nunca impressa) e e removido pela limpeza do harness.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import sharp from "sharp";

const apiUrl = "http://127.0.0.1:54321";
const container = "supabase_db_adscom-dashboard";
const bucket = "nfc-identity-masters";

function passed(label) { console.log(`PASS ${label}`); }

// Transacao do REGISTRO segurada (psql, papel authenticated com as claims do usuario) para provocar a corrida com a
// exclusao pela API do Storage de forma deterministica.
function heldRegistration(userId, organizationId, assetId, seconds = 2) {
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
      select public.nfc_register_identity_asset('${organizationId}','${assetId}')->>'outcome';
      select pg_sleep(${seconds});
      commit;`);
  });
}

export async function testNfcIdentityWriter({ users, orgA, orgB, key, sql, userIds, runId }) {
  for (const value of [orgA, orgB]) assert.match(value, /^[0-9a-f-]{36}$/);
  const writerClient = createClient(apiUrl, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const signUp = await writerClient.auth.signUp({ email: `rls-${runId}-writer@example.test`, password: `${randomBytes(24).toString("base64url")}aA!9` });
  assert.equal(signUp.error, null, "Criacao do gravador de teste falhou");
  const writerId = signUp.data.user.id;
  userIds.push(writerId);
  sql(`insert into nfc_private.identity_storage_writers(user_id) values ('${writerId}');`);
  const token = async (client) => (await client.auth.getSession()).data.session.access_token;
  const tokens = { writer: signUp.data.session.access_token, a: await token(users.a.client), b: await token(users.b.client),
    admin: await token(users.admin.client), none: await token(users.none.client), anon: key };
  const headers = (who, extra = {}) => ({ apikey: key, Authorization: `Bearer ${tokens[who]}`, ...extra });
  const image = await sharp({ create: { width: 8, height: 6, channels: 3, background: "#1558c9" } }).webp().toBuffer();
  const describe = (meta) => Buffer.from(JSON.stringify(meta)).toString("base64");
  // Descricao padrao como a do servidor (M1.7): md5 e bytes do CONTEUDO enviado, conferidos com eTag e tamanho do Storage.
  const described = (body) => ({ sha256: "a".repeat(64), width: 8, height: 6, md5: createHash("md5").update(body).digest("hex"), bytes: body.length });
  const upload = (who, path, { contentType = "image/webp", upsert = false, meta = "auto", body = image } = {}) => {
    const description = meta === "auto" ? described(body) : meta;
    return fetch(`${apiUrl}/storage/v1/object/${bucket}/${path}`, { method: "POST", body,
      headers: headers(who, { "Content-Type": contentType, "x-upsert": String(upsert), ...(description ? { "x-metadata": describe(description) } : {}) }) });
  };
  const download = (who, path) => fetch(`${apiUrl}/storage/v1/object/authenticated/${bucket}/${path}`, { headers: headers(who) });
  const remove = (who, paths) => fetch(`${apiUrl}/storage/v1/object/${bucket}`, { method: "DELETE",
    headers: headers(who, { "Content-Type": "application/json" }), body: JSON.stringify({ prefixes: paths }) });
  const register = async (who, organizationId, assetId) => {
    const response = await fetch(`${apiUrl}/rest/v1/rpc/nfc_register_identity_asset`, { method: "POST",
      headers: headers(who, { "Content-Type": "application/json" }), body: JSON.stringify({ organization_id: organizationId, asset_id: assetId }) });
    const body = await response.json().catch(() => null);
    return response.ok ? { outcome: body.outcome, asset: body.asset } : { code: body?.code ?? String(response.status) };
  };
  const exists = (path) => sql(`select count(*) from storage.objects where bucket_id='${bucket}' and name='${path}';`).trim() === "1";
  const registered = (assetId) => sql(`select count(*) from public.nfc_identity_assets where id='${assetId}';`).trim() === "1";
  const newPath = (organizationId, ext = "webp") => { const asset = randomUUID(); return { asset, path: `${organizationId}/${asset}/master.${ext}` }; };
  const writerPaths = () => sql(`select name from storage.objects where bucket_id='${bucket}' and owner_id='${writerId}'
    and split_part(name,'/',1) in ('${orgA}','${orgB}');`).trim().split("\n").filter(Boolean);

  try {
    // ===== Escalada: o gravador nao recebe vinculo nem papel; usuario vinculado nao vira gravador =====
    const memberInsert = await users.admin.client.from("organization_members").insert({ organization_id: orgA, user_id: writerId });
    assert.equal(memberInsert.error?.code, "23514");
    const roleInsert = await users.admin.client.from("user_global_roles").insert({ user_id: writerId, role: "ADMIN_ADSCOM" });
    assert.ok(roleInsert.error, "Papel global para o gravador deveria falhar");
    assert.throws(() => sql(`insert into nfc_private.identity_storage_writers(user_id) values ('${users.a.id}');`));
    assert.equal(sql(`select (select count(*) from public.organization_members where user_id='${writerId}')
      + (select count(*) from public.user_global_roles where user_id='${writerId}');`).trim(), "0");
    passed("M1.6 escalada: ADMIN nao vincula o gravador (23514), papel global negado, usuario vinculado nao vira gravador");

    // ===== Gravador: grava so no padrao, sem sobrescrever; nao alcanca dados nem administracao =====
    const first = newPath(orgA);
    assert.equal((await upload("writer", first.path)).status, 200);
    assert.equal(sql(`select owner_id||'|'||(metadata->>'mimetype')||'|'||(user_metadata->>'width') from storage.objects
      where bucket_id='${bucket}' and name='${first.path}';`).trim(), `${writerId}|image/webp|8`);
    assert.ok(!(await upload("writer", first.path, { upsert: true })).ok, "upsert");
    for (const path of [`${orgA}/qualquer.webp`, `${orgA}/${randomUUID()}/original.webp`, `${orgA}/${randomUUID()}/master.gif`,
      `${orgA}/${randomUUID()}/sub/master.webp`]) assert.ok(!(await upload("writer", path)).ok, path);
    assert.ok(!(await upload("writer", newPath(orgA).path, { contentType: "image/gif" })).ok, "tipo fora do bucket");
    const move = await fetch(`${apiUrl}/storage/v1/object/move`, { method: "POST", headers: headers("writer", { "Content-Type": "application/json" }),
      body: JSON.stringify({ bucketId: bucket, sourceKey: first.path, destinationKey: newPath(orgB).path }) });
    assert.ok(!move.ok && exists(first.path), "move");
    const publicBucket = await fetch(`${apiUrl}/storage/v1/bucket/${bucket}`, { method: "PUT",
      headers: headers("writer", { "Content-Type": "application/json" }), body: JSON.stringify({ public: true }) });
    assert.ok(!publicBucket.ok && sql(`select public from storage.buckets where id='${bucket}';`).trim() === "f", "bucket publico");
    for (const table of ["organizations", "organization_members", "nfc_menus", "nfc_identity_assets", "locations", "nfc_plates"]) {
      const response = await fetch(`${apiUrl}/rest/v1/${table}?select=*`, { headers: headers("writer") });
      const body = await response.json();
      assert.ok(Array.isArray(body) ? body.length === 0 : !response.ok, table);
    }
    assert.equal((await register("writer", orgA, first.asset)).code, "42501");
    assert.ok((await download("writer", first.path)).ok, "gravador le o proprio orfao (exigido pela exclusao)");
    passed("M1.6 gravador: so INSERT no padrao, sem upsert/move/tipo estranho; sem dados, sem bucket publico e sem registro");

    // ===== CLIENTE, outra empresa, sem vinculo e anonimo =====
    assert.ok(!(await upload("a", newPath(orgA).path)).ok, "CLIENTE grava");
    assert.ok(!(await upload("admin", newPath(orgA).path)).ok, "ADMIN grava");
    assert.ok((await download("a", first.path)).ok, "CLIENTE A le a mestre da propria empresa");
    assert.ok(!(await download("b", first.path)).ok && !(await download("none", first.path)).ok && !(await download("anon", first.path)).ok);
    for (const who of ["b", "none"]) assert.equal((await register(who, orgA, first.asset)).code, "42501", who);
    assert.equal((await register("anon", orgA, first.asset)).code, "42501");
    const orphanCall = await fetch(`${apiUrl}/rest/v1/rpc/nfc_identity_orphan_candidates`, { method: "POST",
      headers: headers("a", { "Content-Type": "application/json" }), body: "{}" });
    assert.equal((await orphanCall.json()).code, "42501");
    passed("M1.6 isolamento: CLIENTE/ADMIN nao gravam; B, sem vinculo e anonimo nao leem nem registram; CLIENTE nao lista orfaos");

    // ===== Registro: revalidacao, prova pelo Storage, metadados declarados so descritivos =====
    const committed = await register("a", orgA, first.asset);
    assert.deepEqual(committed, { outcome: "COMMITTED", asset: { id: first.asset, organizationId: orgA, format: "webp", width: 8, height: 6 } });
    assert.equal((await register("a", orgA, first.asset)).outcome, "IDEMPOTENT_REPLAY");
    assert.equal((await register("admin", orgB, first.asset)).code, "22023");
    assert.ok(!(await download("writer", first.path)).ok, "registrado some para o gravador");
    await remove("writer", [first.path]);
    assert.ok(exists(first.path), "gravador nao apaga registrado");
    await remove("a", [first.path]);
    assert.ok(exists(first.path), "CLIENTE nao apaga");
    const mismatch = newPath(orgA, "png");
    assert.equal((await upload("writer", mismatch.path, { contentType: "image/webp" })).status, 200);
    const noMeta = newPath(orgA);
    assert.equal((await upload("writer", noMeta.path, { meta: null })).status, 200);
    const badMeta = newPath(orgA);
    assert.equal((await upload("writer", badMeta.path, { meta: { sha256: "x", width: 0, height: "6" } })).status, 200);
    for (const [label, item] of [["tipo x extensao", mismatch], ["sem metadados", noMeta], ["metadados invalidos", badMeta]]) {
      assert.equal((await register("a", orgA, item.asset)).code, "22023", label);
      assert.ok(!registered(item.asset), label);
    }
    assert.equal((await register("a", orgA, randomUUID())).code, "22023");
    const inB = newPath(orgB);
    assert.equal((await upload("writer", inB.path)).status, 200);
    assert.equal((await register("a", orgB, inB.asset)).code, "42501");
    assert.equal((await register("a", orgA, inB.asset)).code, "22023");
    assert.equal((await register("b", orgB, inB.asset)).outcome, "COMMITTED");
    passed("M1.6 registro: COMMITTED/IDEMPOTENT_REPLAY, formato do Storage; tipo divergente, sem/invalidos metadados e outra empresa recusados");

    // ===== Concorrencia 1: registros simultaneos do mesmo ativo (CLIENTE e ADMIN) =====
    const parallel = newPath(orgA);
    assert.equal((await upload("writer", parallel.path)).status, 200);
    const results = await Promise.all(Array.from({ length: 8 }, (_, index) => register(index % 2 ? "admin" : "a", orgA, parallel.asset)));
    const outcomes = results.map(result => result.outcome ?? result.code);
    assert.equal(outcomes.filter(value => value === "COMMITTED").length, 1, JSON.stringify(outcomes));
    assert.ok(outcomes.every(value => ["COMMITTED", "IDEMPOTENT_REPLAY", "PT409", "40001"].includes(value)), JSON.stringify(outcomes));
    assert.equal(sql(`select count(*) from public.nfc_identity_assets where id='${parallel.asset}';`).trim(), "1");
    passed(`M1.6 concorrencia: 8 registros simultaneos -> 1 COMMITTED, sem duplicata (${[...new Set(outcomes)].sort().join(",")})`);

    // ===== Concorrencia 2 (deterministica): registro SEGURADO x exclusao do orfao pela API do Storage =====
    const raced = newPath(orgA);
    assert.equal((await upload("writer", raced.path)).status, 200);
    const holder = heldRegistration(users.a.id, orgA, raced.asset);
    for (let attempt = 0; ; attempt++) {
      if (sql(`select count(*) from pg_stat_activity where pid <> pg_backend_pid() and state = 'active' and query like '%pg_sleep(%';`).trim() === "1") break;
      assert.ok(attempt < 40, "Sessao que segura o registro nao iniciou");
      await delay(100);
    }
    const deletion = await remove("writer", [raced.path]);
    const held = await holder;
    assert.equal(held.code, 0, "registro segurado falhou");
    assert.match(held.stdout, /COMMITTED/);
    assert.ok(registered(raced.asset), "ativo registrado");
    assert.ok(exists(raced.path), `exclusao concorrente apagou objeto registrado (HTTP ${deletion.status})`);
    passed("M1.6 concorrencia: exclusao do gravador durante o registro espera e NAO apaga o objeto registrado");

    // ===== Concorrencia 3 (sem coordenacao): exclusao e registro disparados juntos; invariante sempre valido =====
    for (let round = 0; round < 6; round++) {
      const item = newPath(orgA);
      assert.equal((await upload("writer", item.path)).status, 200);
      const [, result] = await Promise.all([remove("writer", [item.path]), register("a", orgA, item.asset)]);
      if (registered(item.asset)) assert.ok(exists(item.path), `registro sem objeto (rodada ${round})`);
      else assert.ok(["22023", "40001", "PT409"].includes(result.code), JSON.stringify(result));
    }
    passed("M1.6 concorrencia: exclusao x registro simultaneos nunca deixam ativo registrado sem objeto");

    // ===== Orfaos: limpeza pelo proprio gravador; candidatos so apos 24 h =====
    const orphan = newPath(orgA);
    assert.equal((await upload("writer", orphan.path)).status, 200);
    const candidates = async () => {
      const response = await fetch(`${apiUrl}/rest/v1/rpc/nfc_identity_orphan_candidates`, { method: "POST",
        headers: headers("writer", { "Content-Type": "application/json" }), body: "{}" });
      assert.ok(response.ok);
      return (await response.json()).filter(name => name.startsWith(`${orgA}/`) || name.startsWith(`${orgB}/`));
    };
    assert.ok(!(await candidates()).includes(orphan.path), "recente nao e candidato");
    // Somente local: o proprietario envelhece a linha de metadados para simular 25 h.
    sql(`update storage.objects set created_at = now() - interval '25 hours' where bucket_id='${bucket}' and name='${orphan.path}';`);
    assert.ok((await candidates()).includes(orphan.path), "antigo e candidato");
    assert.ok(!(await candidates()).includes(first.path), "registrado nunca e candidato");
    assert.ok((await remove("writer", [orphan.path])).ok);
    assert.ok(!exists(orphan.path) && !(await candidates()).includes(orphan.path));
    passed("M1.6 orfaos: candidato so sem registro e com mais de 24 h; o proprio gravador apaga sem chave administrativa");
  } finally {
    // Limpeza local: linhas de ativos destas empresas (proprietario) e depois os objetos, agora orfaos, pelo gravador.
    // Somente os ativos DESTE modulo (objetos do seu gravador): ativos de fixtures de outros modulos seguem para a limpeza final.
    sql(`delete from public.nfc_identity_assets where organization_id in ('${orgA}','${orgB}') and master_object in (select name from storage.objects where bucket_id='${bucket}' and owner_id='${writerId}');`);
    const leftovers = writerPaths();
    if (leftovers.length) await remove("writer", leftovers);
    writerClient.auth.stopAutoRefresh();
    assert.deepEqual(writerPaths(), [], "Limpeza de objetos do gravador incompleta");
  }
}
