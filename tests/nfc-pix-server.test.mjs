import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { pixQrMatrix } from "../src/lib/nfc/pix-qr.ts";
import { parsePixKeyring } from "../src/lib/nfc/pix-keyring.ts";
import { openPixRecipient, pixRecordContext, sealPixRecipient } from "../src/lib/nfc/pix-record.ts";
import { serializePixBrCode } from "../src/lib/nfc/pix.ts";

// 08F.2: modulos de SERVIDOR do Pix (dados ficticios).
const recipient = { keyType: "EVP", key: "123e4567-e12b-12d1-a456-426655440000", merchantName: "Fulano de Tal", merchantCity: "BRASILIA" };
const ids = { organizationId: "11111111-1111-4111-8111-111111111111", locationId: "22222222-2222-4222-8222-222222222222" };
const keyringJson = (over = {}) => JSON.stringify({ version: 1, environment: "local", activeKeyId: "local-1",
  keys: [{ id: "local-1", key: randomBytes(32).toString("base64url") }], ...over });

test("08F.2 QR no servidor: matriz deterministica, correcao M, somente caminho de modulos", () => {
  const payload = serializePixBrCode(recipient, 1250);
  const a = pixQrMatrix(payload);
  assert.deepEqual(a, pixQrMatrix(payload));
  assert.ok(Number.isInteger(a.size) && a.size >= 21 && a.size <= 177 && (a.size - 17) % 4 === 0);
  assert.match(a.d, /^(?:M\d{1,3} \d{1,3}h1v1h-1z)+$/);
  assert.notDeepEqual(a, pixQrMatrix(serializePixBrCode(recipient, null)), "valor muda o QR");
  for (const bad of ["", "x".repeat(600), "PIX-ç", 12]) assert.throws(() => pixQrMatrix(bad));
});

test("08F.2 chaveiro: formato fechado do ensaio de custodia; ausente => indisponivel", () => {
  assert.equal(parsePixKeyring(undefined), null);
  assert.equal(parsePixKeyring(""), null);
  const ring = parsePixKeyring(keyringJson());
  assert.equal(ring.environment, "local");
  for (const bad of ["{", keyringJson({ version: 2 }), keyringJson({ activeKeyId: "outra" }), keyringJson({ extra: 1 }),
    keyringJson({ keys: [{ id: "local-1", key: "curta" }] }), keyringJson({ environment: "Prod!" })]) {
    assert.throws(() => parsePixKeyring(bad), /PIX_KEYRING_INVALID/);
  }
});

test("08F.2 lacre do recebedor: cifrado e vinculado a empresa, unidade e revisao", () => {
  const ring = parsePixKeyring(keyringJson());
  const context = pixRecordContext(ring, { ...ids, revision: 3 });
  const envelope = sealPixRecipient(ring, context, recipient);
  assert.ok(!JSON.stringify(envelope).includes("Fulano") && !JSON.stringify(envelope).includes("123e4567"));
  assert.deepEqual(openPixRecipient(ring, context, "EVP", envelope), recipient);
  assert.throws(() => openPixRecipient(ring, { ...context, revision: 4 }, "EVP", envelope), "revisao errada");
  assert.throws(() => openPixRecipient(ring, pixRecordContext(ring, { ...ids, locationId: "33333333-3333-4333-8333-333333333333", revision: 3 }), "EVP", envelope));
  assert.throws(() => openPixRecipient(ring, context, "CPF", envelope), "tipo em claro precisa bater com o cifrado");
  assert.throws(() => sealPixRecipient(ring, context, { ...recipient, key: "nao-e-evp" }), "valida antes de cifrar");
  const other = parsePixKeyring(keyringJson());
  assert.throws(() => openPixRecipient(other, context, "EVP", envelope), "outra chave");
});
