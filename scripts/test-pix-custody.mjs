// Ensaio EXCLUSIVAMENTE sintetico. Nao e gerador operacional nem formato de backup aprovado.
// A raiz temporaria deve ser criada externamente com ACL restrita antes da execucao.
// Nao recebe segredo por argumento/env: chave de transporte ficticia via stdin do filho.
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { readFile, writeFile, copyFile, unlink, readdir, lstat, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import { isAbsolute, join, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { createPixCrypto } from "../src/lib/nfc/pix-crypto.ts";

const context = { environment: "synthetic-custody", purpose: "pix-data",
  organizationId: "11111111-1111-4111-8111-111111111111", locationId: "22222222-2222-4222-8222-222222222222",
  recordId: "33333333-3333-4333-8333-333333333333", revision: 1 };
const transportContext = { ...context, recordId: "44444444-4444-4444-8444-444444444444" };
const plaintext = Buffer.from("SOMENTE DADOS FICTICIOS — ensaio Pix de recuperação\n", "utf8");
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const files = ["original.synthetic.json", "copy.synthetic.encrypted.json", "challenge.synthetic.json"];
let stage = "PREFLIGHT";

function parseKeyring(bytes, environment) {
  assert.ok(bytes.length > 0 && bytes.length <= 16384);
  const value = JSON.parse(bytes.toString("utf8"));
  assert.deepEqual(Object.keys(value).sort(), ["activeKeyId", "environment", "keys", "version"]);
  assert.equal(value.version, 1);
  assert.equal(value.environment, environment);
  assert.ok(Array.isArray(value.keys) && value.keys.length > 0 && value.keys.length <= 32);
  const keys = new Map();
  for (const item of value.keys) {
    assert.deepEqual(Object.keys(item).sort(), ["id", "key"]);
    assert.equal(typeof item.key, "string");
    assert.match(item.key, /^[A-Za-z0-9_-]{43}$/);
    const key = Buffer.from(item.key, "base64url");
    assert.equal(key.length, 32);
    assert.equal(key.toString("base64url"), item.key);
    assert.equal(keys.has(item.id), false);
    keys.set(item.id, key);
  }
  return createPixCrypto({ activeKeyId: value.activeKeyId, keys });
}
async function exclusive(root, name, bytes) {
  await writeFile(join(root, name), bytes, { flag: "wx", mode: 0o600 });
}
function verifyWindowsAcl(root) {
  const literal = root.replaceAll("'", "''");
  const command = `$ErrorActionPreference='Stop'
  $owner=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $allowed=@($owner,'S-1-5-18','S-1-5-32-544')
  $items=@(Get-Item -LiteralPath '${literal}') + @(Get-ChildItem -LiteralPath '${literal}' -Force)
  foreach($item in $items) {
    if($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint){throw 'UNSAFE_PATH'}
    $acl=Get-Acl -LiteralPath $item.FullName
    if($acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $owner){throw 'OWNER'}
    if($item.PSIsContainer -and -not $acl.AreAccessRulesProtected){throw 'INHERITANCE'}
    $rules=@($acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]))
    if($rules.Count -ne 3){throw 'RULE_COUNT'}
    foreach($rule in $rules){if($rule.IdentityReference.Value -notin $allowed -or $rule.AccessControlType -ne 'Allow' -or $rule.FileSystemRights -ne 'FullControl'){throw 'ACL'}}
  }`;
  const result = spawnSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(command, "utf16le").toString("base64")],
    { encoding: "utf8", windowsHide: true, timeout: 15000 });
  if (result.status !== 0) {
    console.error(JSON.stringify({ check: "ACL", exit: result.status,
      launchError: ["ENOENT", "EACCES", "EPERM", "ETIMEDOUT"].includes(result.error?.code) ? result.error.code : null,
      category: ["UNSAFE_PATH", "OWNER", "INHERITANCE", "RULE_COUNT", "ACL"].find(code => result.stderr?.includes(code)) ?? "UNCLASSIFIED" }));
    // Esta consulta so manipula metadados ACL; remover caminhos/SIDs do diagnostico.
    console.error((result.stderr ?? "").replaceAll(root, "<synthetic>").replace(/S-1-[0-9-]+/g, "<sid>").slice(0, 1800));
    throw new Error("ACL_CHECK_FAILED");
  }
  // PowerShell pode emitir BOM em stdout mesmo sem dados; nao representa uma ACL.
  assert.equal(result.stdout.replace(/^\uFEFF/, "").trim(), "", "ACL_UNEXPECTED_OUTPUT");
}
function subprocess(mode, root, transportKey) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), mode, root], {
      stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
      // Sem herdar configuracao ou credenciais do projeto.
      env: { SystemRoot: process.env.SystemRoot ?? "C:\\Windows" },
    });
    let output = "", stderrSeen = false, timeout = false;
    const timer = setTimeout(() => { timeout = true; child.kill(); }, 15000);
    child.stdout.on("data", bytes => { output += bytes.toString("utf8"); if (output.length > 2048) child.kill(); });
    child.stderr.on("data", () => { stderrSeen = true; }); // Nunca retransmitir stderr bruto.
    child.on("error", () => { clearTimeout(timer); reject(new Error("CHILD_START_FAILED")); });
    child.stdin.on("error", () => {});
    child.on("close", code => {
      clearTimeout(timer);
      if (timeout || code !== 0 || stderrSeen) return reject(new Error("CHILD_FAILED"));
      try { resolve(JSON.parse(output)); } catch { reject(new Error("CHILD_RESULT_INVALID")); }
    });
    child.stdin.end(transportKey);
  });
}
async function main() {
  const [mode, root] = process.argv.slice(2);
  assert.ok(["run", "prepare", "recover", "inspect-acl"].includes(mode));
  assert.ok(isAbsolute(root) && /^adscom-pix-custody-synthetic-[a-f0-9]{32}$/.test(basename(root)));
  assert.equal((await lstat(root)).isSymbolicLink(), false);
  assert.equal((await lstat(root)).isDirectory(), true);
  assert.equal((await realpath(root)).toLowerCase(), root.toLowerCase());
  if (mode === "inspect-acl") { verifyWindowsAcl(root); console.log("ACL_PASS"); return; }
  if (mode === "run") {
    assert.deepEqual(await readdir(root), []);
    const transportKey = randomBytes(32); // Descartavel, somente em memoria/pipes.
    try {
      stage = "PREPARE_CHILD";
      const prepared = await subprocess("prepare", root, transportKey);
      assert.equal(prepared.status, "PREPARED");
      stage = "SOURCE_ACL";
      verifyWindowsAcl(root);
      stage = "COPY";
      const encrypted = await readFile(join(root, files[1]));
      const encryptedHash = digest(encrypted);
      await copyFile(join(root, files[1]), join(root, "recovered-copy.synthetic.json"), constants.COPYFILE_EXCL);
      assert.equal(digest(await readFile(join(root, "recovered-copy.synthetic.json"))), encryptedHash);
      // O processo que conheceu as chaves Pix ja terminou. Remover o original
      // ANTES de iniciar o processo que le exclusivamente a copia recuperada.
      stage = "REMOVE_ORIGINAL";
      await unlink(join(root, files[0]));
      await unlink(join(root, files[1]));
      stage = "RECOVERY_CHILD";
      const recovered = await subprocess("recover", root, transportKey);
      assert.equal(recovered.status, "RECOVERED");
      assert.equal(recovered.sha256, digest(plaintext));
      assert.equal(recovered.bytes, plaintext.length);
      assert.equal(recovered.negativeChecks, 5);
      stage = "RECOVERY_ACL";
      verifyWindowsAcl(root);
      assert.deepEqual((await readdir(root)).sort(), ["challenge.synthetic.json", "recovered-copy.synthetic.json"]);
      stage = "CLEANUP";
      await unlink(join(root, "challenge.synthetic.json"));
      await unlink(join(root, "recovered-copy.synthetic.json"));
      assert.deepEqual(await readdir(root), []);
      console.log(JSON.stringify({ status: "PASS", prepareExit: 0, recoveryExit: 0,
        originalAbsentBeforeRecovery: true, bytes: recovered.bytes, sha256: recovered.sha256,
        encryptedCopySha256: encryptedHash, negativeChecks: recovered.negativeChecks, aclVerified: true, temporaryFilesRemoved: true }));
    } finally { transportKey.fill(0); }
    return;
  }
  const input = [];
  for await (const bytes of process.stdin) input.push(bytes);
  const transportKey = Buffer.concat(input);
  assert.equal(transportKey.length, 32);
  const transport = createPixCrypto({ activeKeyId: "synthetic-transport", keys: new Map([["synthetic-transport", transportKey]]) });
  transportKey.fill(0);
  if (mode === "prepare") {
    const keyring = { version: 1, environment: context.environment, activeKeyId: "v2",
      keys: [{ id: "v1", key: randomBytes(32).toString("base64url") }, { id: "v2", key: randomBytes(32).toString("base64url") }] };
    const bytes = Buffer.from(JSON.stringify(keyring));
    const current = parseKeyring(bytes, context.environment);
    const old = parseKeyring(Buffer.from(JSON.stringify({ ...keyring, activeKeyId: "v1" })), context.environment);
    const challenge = { old: old.encrypt(plaintext, context), current: current.encrypt(plaintext, context) };
    await exclusive(root, files[0], bytes);
    // Prova do carregamento em processo servidor a partir de arquivo externo.
    assert.deepEqual(parseKeyring(await readFile(join(root, files[0])), context.environment).decrypt(challenge.current, context), plaintext);
    await exclusive(root, files[1], JSON.stringify(transport.encrypt(bytes, transportContext)));
    await exclusive(root, files[2], JSON.stringify(challenge));
    bytes.fill(0);
    console.log(JSON.stringify({ status: "PREPARED" }));
  } else {
    await assert.rejects(lstat(join(root, files[0])), { code: "ENOENT" });
    await assert.rejects(lstat(join(root, files[1])), { code: "ENOENT" });
    const copy = JSON.parse(await readFile(join(root, "recovered-copy.synthetic.json"), "utf8"));
    const recovered = transport.decrypt(copy, transportContext);
    const crypto = parseKeyring(recovered, context.environment);
    const challenge = JSON.parse(await readFile(join(root, files[2]), "utf8"));
    assert.deepEqual(crypto.decrypt(challenge.old, context), plaintext);
    const result = crypto.decrypt(challenge.current, context);
    assert.deepEqual(result, plaintext);
    const badTag = Buffer.from(copy.tag, "base64url"); badTag[0] ^= 1;
    assert.throws(() => transport.decrypt({ ...copy, tag: badTag.toString("base64url") }, transportContext));
    assert.throws(() => transport.decrypt({ ...copy, ciphertext: copy.ciphertext.slice(0, -5) }, transportContext));
    const wrong = createPixCrypto({ activeKeyId: "synthetic-transport", keys: new Map([["synthetic-transport", Buffer.alloc(32, 7)]]) });
    assert.throws(() => wrong.decrypt(copy, transportContext));
    assert.throws(() => parseKeyring(recovered, "other-environment"));
    assert.throws(() => crypto.decrypt(challenge.current, { ...context, revision: 2 }));
    recovered.fill(0);
    console.log(JSON.stringify({ status: "RECOVERED", bytes: result.length, sha256: digest(result), negativeChecks: 5 }));
    result.fill(0);
  }
}
main().catch(error => { console.error(JSON.stringify({ status: "PIX_CUSTODY_SYNTHETIC_FAILED", stage,
  code: ["ACL_CHECK_FAILED", "CHILD_FAILED", "CHILD_START_FAILED", "CHILD_RESULT_INVALID"].includes(error?.message) ? error.message : "VALIDATION_FAILED" })); process.exitCode = 1; });
