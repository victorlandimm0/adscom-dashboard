import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import {
  clearedPendingCookieOptions, currentPendingBlock, openPendingBlock, pendingBlockCookie, pendingBlockMaxAgeSeconds,
  pendingCookieOptions, pendingFutureToleranceMs, readPendingCookieKey, sealPendingBlock,
} from "../src/lib/nfc/pending-block-cookie.ts";

// Chaves geradas em tempo de teste; nenhum segredo fixo no repositório.
const newKey = () => randomBytes(32).toString("base64url");
const cp = (...points) => String.fromCodePoint(...points);
const admin = "18000000-0000-4000-8000-000000000003";
const otherAdmin = "18000000-0000-4000-8000-000000000007";
const pending = {
  operation: "BLOCK", organizationId: "28000000-0000-4000-8000-000000000001", plateId: "48000000-0000-4000-8000-000000000001",
  expectedBlockId: null, idempotencyKey: "blk-0b8a3f52-1c2d-4e5f-8a9b-0c1d2e3f4a5b", reason: `Denúncia ${cp(0x1f6a8)} de uso indevido`,
};
const now = 1_800_000_000_000;

test("chave: exatamente 32 bytes em Base64URL canônico; sem padrão nem fallback", () => {
  const raw = newKey();
  assert.equal(readPendingCookieKey(raw).length, 32);
  const invalid = [undefined, "", "curta", raw.slice(0, 42), `${raw}A`, `${raw}=`, Buffer.from(randomBytes(32)).toString("base64").replace(/=$/, "") + "=",
    randomBytes(31).toString("base64url"), randomBytes(33).toString("base64url"), randomBytes(16).toString("hex"), Buffer.alloc(32).toString("base64url"),
    Buffer.alloc(32, 7).toString("base64url"), raw.slice(0, 42) + "B" /* bits finais não canônicos */];
  for (const value of invalid) {
    if (value !== undefined && /^[A-Za-z0-9_-]{43}$/.test(value) && Buffer.from(value, "base64url").toString("base64url") === value
      && !Buffer.from(value, "base64url").every((b, _, all) => b === all[0])) continue; // "B" final pode ser canônico por acaso
    assert.equal(readPendingCookieKey(value), null, String(value));
  }
  const saved = process.env.NFC_PENDING_COOKIE_SECRET;
  try {
    delete process.env.NFC_PENDING_COOKIE_SECRET;
    assert.equal(readPendingCookieKey(), null, "Variável ausente: indisponível");
    process.env.NFC_PENDING_COOKIE_SECRET = "chave-invalida";
    assert.equal(readPendingCookieKey(), null, "Variável inválida: indisponível");
    assert.equal(currentPendingBlock(sealPendingBlock(pending, admin, Date.now(), readPendingCookieKey(raw)), admin), null, "Sem chave válida, nenhuma pendência é recuperada");
    process.env.NFC_PENDING_COOKIE_SECRET = raw;
    assert.equal(currentPendingBlock(sealPendingBlock(pending, admin, Date.now(), readPendingCookieKey(raw)), admin)?.reason, pending.reason);
  } finally {
    if (saved === undefined) delete process.env.NFC_PENDING_COOKIE_SECRET; else process.env.NFC_PENDING_COOKIE_SECRET = saved;
  }
});

test("cifragem autenticada: ida e volta, nonce único, motivo ilegível e tamanho seguro", () => {
  const key = readPendingCookieKey(newKey());
  const sealed = sealPendingBlock(pending, admin, now, key);
  assert.match(sealed, /^v1\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(openPendingBlock(sealed, key, admin, now), { status: "VALID", pending: { ...pending, userId: admin, issuedAt: now } });
  assert.notEqual(sealPendingBlock(pending, admin, now, key), sealed, "Nonce aleatório por cifragem");
  const decoded = Buffer.from(sealed.slice(3), "base64url").toString("latin1");
  for (const fragment of ["Denúncia", "uso indevido", pending.idempotencyKey, pending.plateId, admin, "BLOCK"]) {
    assert.ok(!sealed.includes(fragment) && !decoded.includes(fragment), `Conteúdo não legível: ${fragment}`);
  }
  const unblock = { ...pending, operation: "UNBLOCK", expectedBlockId: "58000000-0000-4000-8000-000000000001", idempotencyKey: "ubk-0b8a3f52-1c2d-4e5f-8a9b-0c1d2e3f4a5b" };
  assert.equal(openPendingBlock(sealPendingBlock(unblock, admin, now, key), key, admin, now).pending.expectedBlockId, unblock.expectedBlockId);
  const worst = sealPendingBlock({ ...pending, reason: cp(0x1f6a8).repeat(500) }, admin, now, key);
  assert.ok(worst.length < 3800, `Pior caso cabe no cookie (${worst.length})`);
  assert.equal(openPendingBlock(worst, key, admin, now).status, "VALID");
  assert.throws(() => sealPendingBlock({ ...pending, reason: "curto" }, admin, now, key));
  assert.throws(() => sealPendingBlock(pending, "x", now, key));
});

test("adulteração, outra chave e formato inválido: recusados sem detalhes", () => {
  const key = readPendingCookieKey(newKey());
  const sealed = sealPendingBlock(pending, admin, now, key);
  const raw = Buffer.from(sealed.slice(3), "base64url");
  for (const index of [0, 11, 12, Math.floor(raw.length / 2), raw.length - 17, raw.length - 1]) {
    const tampered = Buffer.from(raw);
    tampered[index] ^= 0x01;
    assert.deepEqual(openPendingBlock(`v1.${tampered.toString("base64url")}`, key, admin, now), { status: "INVALID" }, `byte ${index}`);
  }
  assert.deepEqual(openPendingBlock(sealed, readPendingCookieKey(newKey()), admin, now), { status: "INVALID" }, "Outra chave");
  for (const value of ["", "v1.", "v2." + sealed.slice(3), sealed.slice(3), `v1.${raw.subarray(0, 28).toString("base64url")}`, `${sealed}!`, `v1.${"A".repeat(4000)}`,
    `v1.${Buffer.from(JSON.stringify({ ...pending, userId: admin, issuedAt: now })).toString("base64url")}`]) {
    assert.deepEqual(openPendingBlock(value, key, admin, now), { status: "INVALID" }, value.slice(0, 20));
  }
});

test("identidade, idade máxima e data futura verificadas no servidor", () => {
  const key = readPendingCookieKey(newKey());
  const sealed = sealPendingBlock(pending, admin, now, key);
  assert.deepEqual(openPendingBlock(sealed, key, otherAdmin, now), { status: "OTHER_USER" }, "Pendência de outro ADMIN");
  assert.equal(openPendingBlock(sealed, key, admin, now + pendingBlockMaxAgeSeconds * 1000).status, "VALID", "Limite de 900 s inclusive");
  assert.deepEqual(openPendingBlock(sealed, key, admin, now + pendingBlockMaxAgeSeconds * 1000 + 1), { status: "EXPIRED" });
  assert.equal(openPendingBlock(sealed, key, admin, now - pendingFutureToleranceMs).status, "VALID", "Dentro da tolerância de relógio");
  assert.deepEqual(openPendingBlock(sealed, key, admin, now - pendingFutureToleranceMs - 1), { status: "FUTURE" });
  assert.deepEqual(openPendingBlock(sealPendingBlock(pending, admin, now + 3_600_000, key), key, admin, now), { status: "FUTURE" });
});

test("atributos: HttpOnly, SameSite=Strict, /admin, 900 s; exclusão com os mesmos atributos", () => {
  assert.equal(pendingBlockCookie, "adscom_nfc_pending_block");
  const options = pendingCookieOptions();
  assert.deepEqual({ ...options, secure: undefined }, { httpOnly: true, secure: undefined, sameSite: "strict", path: "/admin", maxAge: 900 });
  const cleared = clearedPendingCookieOptions();
  assert.deepEqual({ ...cleared, expires: undefined }, { ...options, maxAge: 0, expires: undefined });
  assert.equal(cleared.expires.getTime(), 0, "Expires no passado: exclusão mesmo se Max-Age for descartado");
});
