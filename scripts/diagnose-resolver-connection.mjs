// Diagnóstico LOCAL da conexão do resolvedor público (papel nfc_resolver_executor).
// Lê NFC_RESOLVER_DATABASE_URL de .env.local, tenta conectar como o Next.js faz e imprime só o resultado:
// host, porta, banco, usuário e o código do erro. Nunca imprime a senha nem a string de conexão.
// Uso: node scripts/diagnose-resolver-connection.mjs
import { readFileSync } from "node:fs";
import pg from "pg";

const read = (file) => { try { return readFileSync(file, "utf8"); } catch { return ""; } };
const env = {};
for (const line of read(".env.local").split(/\r?\n/)) {
  const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
  if (match && !line.trim().startsWith("#")) env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
}
const connectionString = process.env.NFC_RESOLVER_DATABASE_URL || env.NFC_RESOLVER_DATABASE_URL;
if (!connectionString) {
  console.log("FALHA: NFC_RESOLVER_DATABASE_URL não está definida em .env.local.");
  process.exit(1);
}

let target;
try {
  const url = new URL(connectionString);
  target = { host: url.hostname, port: url.port || "5432", database: url.pathname.replace(/^\//, ""), user: decodeURIComponent(url.username), hasPassword: url.password.length > 0 };
} catch {
  console.log("FALHA: NFC_RESOLVER_DATABASE_URL não é uma URL válida.");
  process.exit(1);
}
console.log(`Destino: ${target.user}@${target.host}:${target.port}/${target.database} | senha na URL: ${target.hasPassword ? "sim" : "NÃO"}`);

const hints = {
  "28P01": "Senha recusada: a senha do papel no banco não bate com a de .env.local (ou o papel está sem senha).",
  "28000": "Autenticação recusada: o papel não existe ou não pode logar neste banco.",
  "3D000": "O banco informado não existe.",
  "53300": "Limite de conexões do papel atingido (CONNECTION LIMIT 5).",
  "ECONNREFUSED": "Nada escutando nessa porta: o Supabase local não está de pé (rode npm run db:start).",
  "ENOTFOUND": "O host não foi encontrado.",
  "ETIMEDOUT": "A conexão expirou.",
};

const client = new pg.Client({ connectionString, connectionTimeoutMillis: 3000, application_name: "adscom-resolver-diagnostic" });
try {
  await client.connect();
  const { rows } = await client.query("select current_user as usuario, current_setting('default_transaction_read_only') as somente_leitura, current_setting('statement_timeout') as timeout");
  console.log(`OK: conectou como ${rows[0].usuario} (somente leitura: ${rows[0].somente_leitura}; statement_timeout: ${rows[0].timeout}).`);
  console.log("A conexão do resolvedor está saudável; se /p/... ainda responder 503, o problema está depois da conexão.");
} catch (error) {
  const code = error?.code ?? "sem código";
  console.log(`FALHA ao conectar. Código: ${code}`);
  console.log(hints[code] ?? `Mensagem do driver: ${String(error?.message ?? error).replaceAll(connectionString, "<conexão>")}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
