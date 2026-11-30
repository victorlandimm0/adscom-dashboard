// Preparacao SOMENTE LOCAL do chaveiro do Pix (08F.2): grava NFC_PIX_KEYRING em .env.local com UMA chave aleatoria de
// 256 bits, ambiente "local". Idempotente: se ja existe um chaveiro valido, nao altera (trocar a chave tornaria os
// rascunhos e versoes locais indecifraveis). Nunca imprime a chave. Producao: custodia, rotacao e recuperacao PENDENTES
// (docs/nfc-contratos-tecnicos.md, 08F.2) — este script nao e o procedimento de producao.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parsePixKeyring } from "../src/lib/nfc/pix-keyring.ts";

const envFile = ".env.local";
const name = "NFC_PIX_KEYRING";
if (!existsSync(envFile)) throw new Error(".env.local ausente: prepare o ambiente local antes (README).");
const text = readFileSync(envFile, "utf8");
const line = text.split(/\r?\n/).find(item => item.startsWith(`${name}=`));
if (line) {
  const raw = line.slice(name.length + 1).replace(/^'(.*)'$/, "$1");
  parsePixKeyring(raw); // lanca se invalido (sem detalhes)
  console.log(`${name} ja configurado em ${envFile}; nada alterado.`);
} else {
  const keyring = JSON.stringify({ version: 1, environment: "local", activeKeyId: "local-1",
    keys: [{ id: "local-1", key: randomBytes(32).toString("base64url") }] });
  parsePixKeyring(keyring);
  const base = text.endsWith("\n") || text === "" ? text : `${text}\n`;
  writeFileSync(envFile, `${base}${name}='${keyring}'\n`, { encoding: "utf8", mode: 0o600 });
  console.log(`${name} criado em ${envFile} (chave local aleatoria; valor nao exibido). Reinicie o servidor Next.`);
}
