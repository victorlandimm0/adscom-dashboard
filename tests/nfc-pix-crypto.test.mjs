import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { createPixCrypto, PixCryptoError, pixCryptoMaxBytes } from "../src/lib/nfc/pix-crypto.ts";

// Somente chaves ficticias deterministas; nenhum segredo operacional/arquivo/env.
const key1 = Uint8Array.from({length: 32}, (_, i) => i);
const key2 = Uint8Array.from({length: 32}, (_, i) => 255 - i);
const context = Object.freeze({ environment: "synthetic", purpose: "pix-data",
  organizationId: "11111111-1111-4111-8111-111111111111", locationId: "22222222-2222-4222-8222-222222222222",
  recordId: "33333333-3333-4333-8333-333333333333", revision: 1 });
const plain = Buffer.from('Dados ficticios: chave@example.invalid; cidade São Paulo\u0000', "utf8");
const ring = (active = "v1", keys = [["v1", key1]]) => createPixCrypto({ activeKeyId: active, keys: new Map(keys) });
const fails = (fn, code = "DECRYPT_FAILED") => assert.throws(fn, error => {
  assert.ok(error instanceof PixCryptoError);
  assert.equal(error.code, code);
  assert.equal(error.message, code);
  assert.equal(error.cause, undefined);
  assert.deepEqual(Object.keys(error).sort(), ["code", "name"]);
  return true;
});
const alter = value => { const b = Buffer.from(value, "base64url"); b[0] ^= 1; return b.toString("base64url"); };

test("Pix crypto: bytes integrais, envelope fechado e nonces diferentes", () => {
  const crypto = ring();
  const a = crypto.encrypt(plain, context), b = crypto.encrypt(plain, context);
  assert.deepEqual(Object.keys(a).sort(), ["ciphertext", "keyId", "nonce", "tag", "version"]);
  assert.equal(a.version, 1);
  assert.equal(a.keyId, "v1");
  assert.equal(Buffer.from(a.nonce, "base64url").length, 12);
  assert.equal(Buffer.from(a.tag, "base64url").length, 16);
  assert.notEqual(a.nonce, b.nonce);
  assert.notEqual(a.ciphertext, b.ciphertext);
  assert.deepEqual(crypto.decrypt(JSON.parse(JSON.stringify(a)), context), plain);
  assert.deepEqual(crypto.decrypt(b, context), plain);
  assert.equal(JSON.stringify(a).includes("example.invalid"), false);
});

test("Pix crypto: cada dimensao de AAD e autenticada", () => {
  const crypto = ring(), sealed = crypto.encrypt(plain, context);
  for (const [field, value] of [["environment", "production"], ["purpose", "cookie"],
    ["organizationId", context.locationId], ["locationId", context.organizationId],
    ["recordId", context.organizationId], ["revision", 2]]) fails(() => crypto.decrypt(sealed, { ...context, [field]: value }));
  const reversed = Object.fromEntries(Object.entries(context).reverse());
  assert.deepEqual(crypto.decrypt(sealed, reversed), plain);
});

test("Pix crypto: rotacao le antigas e grava somente ativa; keyId tambem autenticado", () => {
  const old = ring().encrypt(plain, context);
  const rotated = ring("v2", [["v1", key1], ["v2", key2], ["alias", key1]]);
  assert.deepEqual(rotated.decrypt(old, context), plain);
  const current = rotated.encrypt(plain, context);
  assert.equal(current.keyId, "v2");
  assert.deepEqual(rotated.decrypt(current, context), plain);
  fails(() => ring().decrypt(current, context));
  fails(() => ring("v2", [["v2", key2]]).decrypt(old, context));
  fails(() => rotated.decrypt({ ...old, keyId: "alias" }, context));
  fails(() => ring("v1", [["v1", key2]]).decrypt(old, context));
});

test("Pix crypto: adulteracao de nonce, ciphertext e tag nunca retorna plaintext parcial", () => {
  const crypto = ring(), sealed = crypto.encrypt(plain, context);
  for (const field of ["nonce", "ciphertext", "tag"]) {
    let returned;
    fails(() => { returned = crypto.decrypt({ ...sealed, [field]: alter(sealed[field]) }, context); });
    assert.equal(returned, undefined);
  }
  assert.deepEqual(crypto.decrypt(sealed, context), plain);
});

test("Pix crypto: todos os truncamentos do ciphertext e tamanho da tag", () => {
  const crypto = ring(), sealed = crypto.encrypt(plain, context);
  const bytes = Buffer.from(sealed.ciphertext, "base64url");
  for (let i = 0; i < bytes.length; i++) fails(() => crypto.decrypt({ ...sealed, ciphertext: bytes.subarray(0, i).toString("base64url") }, context));
  for (let i = 0; i < 16; i++) fails(() => crypto.decrypt({ ...sealed, tag: Buffer.alloc(i).toString("base64url") }, context));
});

test("Pix crypto: envelope estrito, base64url canonico e limites", () => {
  const crypto = ring(), sealed = crypto.encrypt(plain, context);
  for (const value of [null, [], {}, "secret", { ...sealed, version: 2 }, { ...sealed, version: "1" },
    { ...sealed, keyId: "missing" }, { ...sealed, algorithm: "aes-cbc" }]) fails(() => crypto.decrypt(value, context));
  for (const field of Object.keys(sealed)) {
    const copy = { ...sealed }; delete copy[field]; fails(() => crypto.decrypt(copy, context));
  }
  for (const field of ["nonce", "tag", "ciphertext"]) {
    for (const value of [null, 42, "", sealed[field] + "=", " " + sealed[field], "a".repeat(6000), "/+++"]) fails(() => crypto.decrypt({ ...sealed, [field]: value }, context));
  }
  const max = Buffer.alloc(pixCryptoMaxBytes, 42);
  assert.deepEqual(crypto.decrypt(crypto.encrypt(max, context), context), max);
  for (const value of ["plain", null, Buffer.alloc(0), Buffer.alloc(pixCryptoMaxBytes + 1)]) fails(() => crypto.encrypt(value, context), "ENCRYPT_FAILED");
});

test("Pix crypto: chaveiro invalido sem fallback e copia defensiva", () => {
  for (const value of [null, {}, { activeKeyId: "v1", keys: new Map() }, { activeKeyId: "absent", keys: new Map([["v1", key1]]) },
    { activeKeyId: "v1", keys: new Map([["v1", "x".repeat(32)]]) },
    ...[0, 16, 31, 33].map(n => ({ activeKeyId: "v1", keys: new Map([["v1", Buffer.alloc(n)]]) }))]) fails(() => createPixCrypto(value), "KEYRING_INVALID");
  const source = Buffer.from(key1), keys = new Map([["v1", source]]);
  const crypto = createPixCrypto({ activeKeyId: "v1", keys });
  const sealed = crypto.encrypt(plain, context);
  source.fill(0); keys.clear();
  assert.deepEqual(crypto.decrypt(sealed, context), plain);
});

test("Pix crypto: contextos invalidos falham sem dados no diagnostico", () => {
  const crypto = ring(), sealed = crypto.encrypt(plain, context);
  for (const value of [null, {}, { ...context, extra: "secret" }, { ...context, revision: 0 },
    { ...context, revision: 1.5 }, { ...context, revision: Number.MAX_SAFE_INTEGER + 1 },
    { ...context, environment: "secret\n" }, { ...context, organizationId: "secret" }]) {
    fails(() => crypto.encrypt(plain, value), "ENCRYPT_FAILED");
    fails(() => crypto.decrypt(sealed, value));
  }
});

test("Pix crypto: execucao no navegador recusada", () => {
  const url = new URL("../src/lib/nfc/pix-crypto.ts", import.meta.url).href;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e",
    `globalThis.window = {}; try { await import(${JSON.stringify(url)}); process.exitCode = 1; } catch (e) { process.exitCode = e.message === 'PIX_SERVER_ONLY' ? 0 : 2; }`], { encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "");
});
