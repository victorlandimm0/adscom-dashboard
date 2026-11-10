import assert from "node:assert/strict";
import { test } from "node:test";
import { generatePublicCode, isPublicCode } from "../src/lib/nfc/public-code.ts";

test("código público: 22 caracteres Base64URL canônicos de 16 bytes", () => {
  const codes = new Set();
  for (let i = 0; i < 1000; i++) {
    const code = generatePublicCode();
    assert.equal(code.length, 22);
    assert.match(code, /^[A-Za-z0-9_-]{21}[AQgw]$/);
    assert.equal(Buffer.from(code, "base64url").length, 16);
    assert.ok(isPublicCode(code));
    codes.add(code);
  }
  assert.equal(codes.size, 1000);
});

test("código público: rejeita formatos não canônicos e é sensível a caixa", () => {
  // Variantes que diferem apenas na caixa são códigos distintos e ambos válidos.
  for (const value of ["AAAAAAAAAAAAAAAAAAAAAA", "abcdefghijklmnopqrstuQ", "ABCDEFGHIJKLMNOPQRSTUQ", "0123456789-_abcdefghiA"]) assert.ok(isPublicCode(value));
  for (const value of [null, undefined, 1, "", "A".repeat(21), "A".repeat(23), "AAAAAAAAAAAAAAAAAAAAAB",
    "AAAAAAAAAAAAAAAAAAAA+A", "AAAAAAAAAAAAAAAAAAAA/A", "AAAAAAAAAAAAAAAAAAAA=A", "AAAAAAAAAAAAAAAAAAAAA==",
    " AAAAAAAAAAAAAAAAAAAAA", "AAAAAAAAAAAAAAAAAAAAA\n", "AAAAAAAAAAAAAAAAAAAAAá"]) assert.equal(isPublicCode(value), false);
});
