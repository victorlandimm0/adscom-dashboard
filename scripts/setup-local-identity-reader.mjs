// Preparacao SOMENTE LOCAL da identidade LEITORA das imagens-mestre (M3.0, docs/nfc-identidade-schema.md secoes 18-19).
// Le SOMENTE objetos de publicacoes vigentes (policy do bucket); separada do gravador; sem vinculo nem papel global.
// Idempotente: reaproveita a leitora de .env.local quando o login funciona; senao cria um usuario de Auth novo.
// Nunca imprime senha nem token; nao usa service_role; nao aceita URL remota. NAO executar contra o remoto:
// no remoto, a leitora e criada por humano autorizado (alteracao de Auth exige autorizacao especifica).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const apiUrl = "http://127.0.0.1:54321";
const container = "supabase_db_adscom-dashboard";
const envFile = ".env.local";
const emailKey = "NFC_IDENTITY_READER_EMAIL";
const passwordKey = "NFC_IDENTITY_READER_PASSWORD";

function sql(statement) {
  return execFileSync("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"], {
    input: statement, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
  });
}

function readEnv() {
  const text = existsSync(envFile) ? readFileSync(envFile, "utf8") : "";
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (match) values[match[1]] = match[2];
  }
  return { text, values };
}

function writeEnv(text, entries) {
  // Substitui as chaves da leitora e preserva as demais linhas exatamente.
  const kept = text.split(/\r?\n/).filter(line => !Object.keys(entries).some(key => line.startsWith(`${key}=`)));
  while (kept.length && kept[kept.length - 1] === "") kept.pop();
  const lines = [...kept, ...Object.entries(entries).map(([key, value]) => `${key}=${value}`)];
  writeFileSync(envFile, `${lines.join("\n")}\n`, { encoding: "utf8", mode: 0o600 });
}

let client;
try {
  const context = JSON.parse(execFileSync("docker", ["context", "inspect"], { encoding: "utf8", stdio: "pipe" }));
  assert.match(context[0].Endpoints.docker.Host, /^(npipe|unix):/, "Docker precisa ser local");
  const status = JSON.parse(execFileSync(process.execPath, ["node_modules/supabase/dist/supabase.js", "status", "-o", "json"], { encoding: "utf8", stdio: "pipe" }));
  assert.equal(new URL(status.API_URL).origin, apiUrl, "Somente o Supabase local");
  const key = status.PUBLISHABLE_KEY || status.ANON_KEY;
  assert.ok(key, "Chave publica local indisponivel");
  // A migration do M3.0 precisa existir antes de criar o usuario.
  sql("select count(*) from nfc_private.identity_storage_readers;");
  const { text, values } = readEnv();
  const configuredUrl = values.NEXT_PUBLIC_SUPABASE_URL;
  if (configuredUrl) assert.equal(new URL(configuredUrl).origin, apiUrl, ".env.local aponta para fora do Supabase local");
  client = createClient(apiUrl, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });

  let userId = null;
  let created = false;
  if (values[emailKey] && values[passwordKey]) {
    const signIn = await client.auth.signInWithPassword({ email: values[emailKey], password: values[passwordKey] });
    if (!signIn.error) userId = signIn.data.user.id;
  }
  if (!userId) {
    // Novo usuario com e-mail e senha aleatorios: nada previsivel, nada impresso.
    const email = `nfc-identity-reader-${randomBytes(6).toString("hex")}@local.test`;
    const password = randomBytes(32).toString("base64url");
    const signUp = await client.auth.signUp({ email, password });
    assert.equal(signUp.error, null, "Criacao da leitora local falhou");
    assert.ok(signUp.data.session, "Exige confirmacao de e-mail desativada somente no Auth local");
    userId = signUp.data.user.id;
    writeEnv(text, { [emailKey]: email, [passwordKey]: password });
    created = true;
  }
  assert.match(userId, /^[0-9a-f-]{36}$/);
  // A trava do banco recusa usuario com vinculo, papel global ou registro de gravador (23514).
  sql(`insert into nfc_private.identity_storage_readers(user_id) values ('${userId}') on conflict (user_id) do nothing;`);
  const check = sql(`select (select count(*) from nfc_private.identity_storage_readers where user_id='${userId}')
    || ':' || (select count(*) from public.organization_members where user_id='${userId}')
    || ':' || (select count(*) from public.user_global_roles where user_id='${userId}');`).trim();
  assert.equal(check, "1:0:0", "Leitora sem registro ou com vinculo/papel");
  // Prova de login com a credencial gravada (sem imprimir nada sensivel).
  const again = readEnv().values;
  const verify = await client.auth.signInWithPassword({ email: again[emailKey], password: again[passwordKey] });
  assert.equal(verify.error, null, "Login da leitora falhou");
  assert.equal(verify.data.user.id, userId);
  console.log(created ? "Leitora local criada e registrada; credencial gravada em .env.local (nao versionado)."
    : "Leitora local ja existente: login e registro conferidos.");
} catch {
  // Nao imprimir erros completos do SDK/CLI: podem conter credenciais ou sessoes.
  console.error("FAIL: preparacao da leitora local nao concluida. Verifique Docker, Supabase local e a migration 20261120000700.");
  process.exitCode = 1;
} finally {
  client?.auth.stopAutoRefresh();
}
