import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { classifyConfigurationError, isHttpsDestination } from "../src/lib/nfc/plate-configuration.ts";
import { configurationMessages, configurationStatusFor } from "../src/lib/nfc/plate-configuration-flow.ts";
import {
  blockDestination, blockDestinationRpc, classifyDestinationBlockData, isBlockDestinationRequest, isUnblockDestinationRequest,
  newDestinationBlockKey, newDestinationUnblockKey, unblockDestination, unblockDestinationRpc,
} from "../src/lib/nfc/plate-blocks.ts";
import { blockMessages, blockStatusFor, isAnyPendingBlock, isPendingDestinationBlock } from "../src/lib/nfc/plate-blocks-flow.ts";
import {
  openPendingBlock, pendingCookieMaxValueLength, readPendingCookieKey, sealPendingBlock, sealPendingBlockWithinLimit,
} from "../src/lib/nfc/pending-block-cookie.ts";

const cp = (...points) => String.fromCodePoint(...points);
const org = "29000000-0000-4000-8000-000000000001";
const blockId = "59000000-0000-4000-8000-000000000001";
const admin = "19000000-0000-4000-8000-000000000003";
const url = "https://shop.example.com/x";
const reason = "Phishing denunciado no destino";
const hex = (n) => n.toString(16).toUpperCase().padStart(2, "0");
const unreserved = (n) => (n >= 0x30 && n <= 0x39) || (n >= 0x41 && n <= 0x5a) || (n >= 0x61 && n <= 0x7a) || [0x2d, 0x2e, 0x5f, 0x7e].includes(n);

test("F3: as 256 codificações em caminho e query seguem a regra documentada", () => {
  // Regra de referência escrita aqui de forma independente do módulo.
  const previouslyRejected = (n) => n <= 0x1f || n === 0x7f || n === 0x25 || n === 0x2f || n === 0x5c;
  for (let n = 0; n < 256; n++) {
    for (const where of ["https://shop.example.com/a%XXb", "https://shop.example.com/a?q=%XX"]) {
      const value = where.replace("XX", hex(n));
      assert.equal(isHttpsDestination(value), !unreserved(n) && !previouslyRejected(n), value);
      assert.equal(isHttpsDestination(where.replace("XX", hex(n).toLowerCase())), /^[0-9]{2}$/.test(hex(n)) && !unreserved(n) && !previouslyRejected(n),
        `${where} minúsculo ${hex(n)}`);
    }
  }
  for (const ok of ["https://shop.example.com/a%20b", "https://shop.example.com/%C3%A9", "https://shop.example.com/a?x=%3D%26"]) assert.equal(isHttpsDestination(ok), true, ok);
});

test("pedidos e classificação de bloqueio de destino", () => {
  const request = { organizationId: org, destinationUrl: url, idempotencyKey: newDestinationBlockKey(), reason };
  assert.equal(isBlockDestinationRequest(request), true);
  for (const bad of [{ destinationUrl: "https://shop.example.com/%78" }, { destinationUrl: "http://shop.example.com/x" }, { organizationId: "x" }, { reason: "curto" }]) {
    assert.equal(isBlockDestinationRequest({ ...request, ...bad }), false, JSON.stringify(bad));
  }
  assert.equal(isUnblockDestinationRequest({ organizationId: org, expectedBlockId: blockId, idempotencyKey: newDestinationUnblockKey(), reason }), true);
  assert.equal(isUnblockDestinationRequest({ organizationId: org, expectedBlockId: "x", idempotencyKey: newDestinationUnblockKey(), reason }), false);
  assert.match(newDestinationBlockKey(), /^dbk-[0-9a-f-]{36}$/);
  assert.match(newDestinationUnblockKey(), /^dub-[0-9a-f-]{36}$/);
  const body = (outcome, released, extra = {}) => ({ outcome, block: { id: blockId, organizationId: org, targetType: "DESTINATION", released, affectedPlatesAtApply: 3, ...extra } });
  assert.deepEqual(classifyDestinationBlockData(body("COMMITTED", false), { organizationId: org }, "BLOCK"),
    { status: "CONFIRMED", outcome: "COMMITTED", blockId, released: false, affectedPlatesAtApply: 3 });
  assert.equal(classifyDestinationBlockData(body("COMMITTED", true), { organizationId: org, expectedBlockId: blockId }, "UNBLOCK").status, "CONFIRMED");
  for (const [data, req, op] of [[body("COMMITTED", true), { organizationId: org }, "BLOCK"], [body("COMMITTED", false), { organizationId: org, expectedBlockId: blockId }, "UNBLOCK"],
    [body("COMMITTED", false, { organizationId: blockId }), { organizationId: org }, "BLOCK"], [body("COMMITTED", false, { targetType: "PLATE" }), { organizationId: org }, "BLOCK"],
    [body("COMMITTED", false, { affectedPlatesAtApply: -1 }), { organizationId: org }, "BLOCK"], [body("COMMITTED", false, { affectedPlatesAtApply: null }), { organizationId: org }, "BLOCK"],
    [null, { organizationId: org }, "BLOCK"]]) {
    assert.deepEqual(classifyDestinationBlockData(data, req, op), { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" });
  }
});

test("chamadas: uma RPC, sem retentativa, inválido não chega ao banco", async () => {
  const calls = [];
  const client = (...responses) => ({ rpc: async (fn, args) => { calls.push({ fn, args }); const r = responses.shift(); if (r instanceof Error) throw r; return r; } });
  const key = newDestinationBlockKey();
  await blockDestination(client({ data: null, error: { code: "PT409" } }), { organizationId: org, destinationUrl: url, idempotencyKey: key, reason });
  assert.deepEqual(calls.at(-1), { fn: blockDestinationRpc, args: { organization_id: org, destination_url: url, idempotency_key: key, reason } });
  assert.deepEqual(await unblockDestination(client(new Error("lost")), { organizationId: org, expectedBlockId: blockId, idempotencyKey: newDestinationUnblockKey(), reason }),
    { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" });
  assert.equal(calls.at(-1).fn, unblockDestinationRpc);
  const before = calls.length;
  assert.deepEqual(await blockDestination(client(), { organizationId: org, destinationUrl: "https://shop.example.com/%61", idempotencyKey: key, reason }),
    { status: "ABORTED", reason: "INVALID_REQUEST" });
  assert.equal(calls.length, before);
});

test("mensagens: CLIENTE recebe somente 'Destino indisponível por segurança.'; ADMIN tem status de destino", () => {
  assert.deepEqual(classifyConfigurationError({ code: "PT423" }), { status: "ABORTED", reason: "DESTINATION_BLOCKED" });
  assert.equal(configurationStatusFor({ status: "ABORTED", reason: "DESTINATION_BLOCKED" }), "destination-blocked");
  assert.deepEqual(configurationMessages["destination-blocked"], { text: "Destino indisponível por segurança.", success: false });
  const ok = { status: "CONFIRMED", outcome: "COMMITTED", blockId, released: false };
  assert.equal(blockStatusFor(ok, "BLOCK", "DESTINATION"), "destination-block-applied");
  assert.equal(blockStatusFor({ ...ok, released: true }, "UNBLOCK", "DESTINATION"), "destination-block-released");
  assert.equal(blockStatusFor({ status: "ABORTED", reason: "STALE_BLOCK" }, "BLOCK", "DESTINATION"), "destination-block-stale");
  assert.equal(blockStatusFor({ status: "ABORTED", reason: "STALE_BLOCK" }, "BLOCK"), "block-stale", "Placa preserva o status do incremento 5");
  for (const status of ["block-unknown-manual", "destination-block-invalid-url"]) assert.equal(blockMessages[status].success, false);
});

test("F9: pendência de destino cifrada; limite verificado após cifrar; nunca trunca", () => {
  const key = readPendingCookieKey(randomBytes(32).toString("base64url"));
  const pending = { target: "DESTINATION", operation: "BLOCK", organizationId: org, destinationUrl: url, expectedBlockId: null, idempotencyKey: newDestinationBlockKey(), reason };
  assert.equal(isPendingDestinationBlock(pending) && isAnyPendingBlock(pending), true);
  const unblock = { ...pending, operation: "UNBLOCK", destinationUrl: null, expectedBlockId: blockId, idempotencyKey: newDestinationUnblockKey() };
  assert.equal(isPendingDestinationBlock(unblock), true);
  for (const bad of [{ ...pending, destinationUrl: "https://shop.example.com/%61" }, { ...pending, idempotencyKey: newDestinationUnblockKey() },
    { ...unblock, destinationUrl: url }, { ...pending, target: "PLATE" }]) assert.equal(isPendingDestinationBlock(bad), false, JSON.stringify(bad));
  const now = 1_800_000_000_000;
  const sealed = sealPendingBlockWithinLimit(pending, admin, now, key);
  assert.ok(sealed && !sealed.includes("Phishing") && !sealed.includes("shop.example"));
  assert.deepEqual(openPendingBlock(sealed, key, admin, now), { status: "VALID", pending: { ...pending, userId: admin, issuedAt: now } });
  assert.deepEqual(openPendingBlock(sealPendingBlock(unblock, admin, now, key), key, admin, now).pending, { ...unblock, userId: admin, issuedAt: now });
  const reasons = { ascii: "a".repeat(500), acentos: cp(0xe7).repeat(500), emoji: cp(0x1f6a8).repeat(500) };
  for (const [label, why] of Object.entries(reasons)) {
    for (const size of [24, 512, 1024, 1500, 2048]) {
      const destinationUrl = `https://a.example.com/${"x".repeat(size - 22)}`;
      assert.equal(isHttpsDestination(destinationUrl), true);
      const candidate = { ...pending, destinationUrl, reason: why };
      const full = sealPendingBlock(candidate, admin, now, key);
      const limited = sealPendingBlockWithinLimit(candidate, admin, now, key);
      if (full.length <= pendingCookieMaxValueLength) {
        assert.ok(limited && limited.length <= pendingCookieMaxValueLength, `${label}/${size}`);
        assert.equal(openPendingBlock(limited, key, admin, now).pending.destinationUrl, destinationUrl, "Dados íntegros, sem truncamento");
      } else {
        assert.equal(limited, null, `${label}/${size}: acima do limite (${full.length}) não grava`);
      }
    }
  }
  assert.equal(sealPendingBlockWithinLimit({ ...pending, reason: reasons.ascii }, admin, now, key) !== null, true, "Caso comum cabe");
  assert.equal(sealPendingBlockWithinLimit({ ...pending, destinationUrl: `https://a.example.com/${"x".repeat(2026)}`, reason: reasons.emoji }, admin, now, key), null,
    "Pior caso (URL 2048 + motivo emoji) vai para reconciliação manual");
});
