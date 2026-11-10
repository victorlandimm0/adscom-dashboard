import assert from "node:assert/strict";
import { test } from "node:test";
import {
  classifyConfigurationData, classifyConfigurationError, configurePlateDirect, configurePlateDirectRpc,
  isConfigurePlateDirectRequest, isHttpsDestination, newIdempotencyKey,
} from "../src/lib/nfc/plate-configuration.ts";

const plateId = "46000000-0000-4000-8000-000000000001";
const configId = "56000000-0000-4000-8000-000000000001";
const request = { plateId, baseRevision: 0, idempotencyKey: "cfg-k1", destinationUrl: "https://shop.example.com/a" };
const body = (outcome, { revision = 1, id = configId, url = request.destinationUrl } = {}) => ({
  outcome, configurationId: configId,
  plate: { id: plateId, organizationId: "26000000-0000-4000-8000-000000000001", status: "PREPARED", configurationRevision: revision, currentConfigurationId: id },
  current: { id, revision, mode: "DIRECT", destinationUrl: url },
});
const stub = (...responses) => {
  const calls = [];
  return { calls, client: { rpc: async (fn, args) => { calls.push({ fn, args }); const r = responses.shift(); if (r instanceof Error) throw r; return r; } } };
};

test("destino HTTPS: mesmo contrato do banco (casos do pgTAP 006)", () => {
  for (const ok of ["https://shop.example.com/a", "https://shop.example.com/b?ref=nfc", "https://b.example.org/", "https://a-b.example.com.br/x%20y"]) {
    assert.equal(isHttpsDestination(ok), true, ok);
  }
  for (const bad of ["http://shop.example.com/a", "https://localhost/", "https://10.0.0.1/", "https://shop.example.com:8443/",
    "https://shop.example.com/#x", "https://Shop.example.com/", "https://shop.example.com", "https://xn--bcher-kva.example/",
    "https://shop example.com/", "https://shop.example.com/%2F", "https://shop.example.com/a/../b", "https://user@shop.example.com/",
    "https://example/", "https://shop.example.c0m/", "https://shop.internal.example/x", "https://shop.example.com/%e2%82%ac",
    "https://shop.example.com/a\\b", "javascript:alert(1)", `https://shop.example.com/${"a".repeat(2048)}`,
    "https://shop.example.com/é", "https://shop.example.com/a\nb", null, 1]) {
    assert.equal(isHttpsDestination(bad), false, String(bad));
  }
});

test("pedido: UUID, base inteira, chave canonica e destino valido; nada enviado se invalido", async () => {
  assert.equal(isConfigurePlateDirectRequest(request), true);
  for (const bad of [{ ...request, plateId: "x" }, { ...request, baseRevision: -1 }, { ...request, baseRevision: 1.5 },
    { ...request, idempotencyKey: "-x" }, { ...request, idempotencyKey: "a b" }, { ...request, destinationUrl: "http://x.example.com/" }, null]) {
    const s = stub();
    assert.deepEqual(await configurePlateDirect(s.client, bad), { status: "ABORTED", reason: "INVALID_REQUEST" });
    assert.equal(s.calls.length, 0);
  }
  const key = newIdempotencyKey();
  assert.match(key, /^cfg-[0-9a-f-]{36}$/);
  assert.notEqual(key, newIdempotencyKey());
});

test("RPC: argumentos exatos, sem identidade nem organizacao", async () => {
  const s = stub({ data: body("COMMITTED"), error: null });
  await configurePlateDirect(s.client, request);
  assert.equal(s.calls[0].fn, configurePlateDirectRpc);
  assert.deepEqual(s.calls[0].args, { plate_id: plateId, base_revision: 0, idempotency_key: "cfg-k1", destination_url: request.destinationUrl });
});

test("CONFIRMED: commit e replay (replay informa a configuracao atual)", async () => {
  assert.deepEqual(await configurePlateDirect(stub({ data: body("COMMITTED"), error: null }).client, request),
    { status: "CONFIRMED", outcome: "COMMITTED", configurationId: configId, revision: 1, destinationUrl: request.destinationUrl });
  const later = "56000000-0000-4000-8000-000000000009";
  const replay = await configurePlateDirect(stub({ data: body("IDEMPOTENT_REPLAY", { revision: 3, id: later, url: "https://new.example.com/" }), error: null }).client, request);
  assert.deepEqual(replay, { status: "CONFIRMED", outcome: "IDEMPOTENT_REPLAY", configurationId: configId, revision: 3, destinationUrl: "https://new.example.com/" });
});

test("ABORTED: somente codigos do banco ou do PostgREST", () => {
  for (const [code, reason] of [["42501", "FORBIDDEN"], ["PT409", "REVISION_CONFLICT"], ["40001", "REVISION_CONFLICT"], ["23505", "IDEMPOTENCY_CONFLICT"],
    ["22023", "INVALID_REQUEST"], ["23514", "INCONSISTENT"], ["23503", "INCONSISTENT"], ["55000", "ISOLATION_UNAVAILABLE"],
    ["XX000", "TRANSACTION_ABORTED"], ["PGRST301", "FORBIDDEN"], ["PGRST303", "FORBIDDEN"]]) {
    assert.deepEqual(classifyConfigurationError({ code, message: "x" }), { status: "ABORTED", reason }, code);
  }
});

test("UNKNOWN: rede, timeout, gateway ou 2xx inverificavel nunca viram falha definitiva", async () => {
  for (const response of [new Error("fetch failed"), Object.assign(new Error("aborted"), { name: "AbortError" }),
    { data: null, error: { message: "TypeError: fetch failed", code: "" } }, { data: null, error: { message: "504 Gateway Time-out" } },
    { data: null, error: null }, { data: { outcome: "COMMITTED" }, error: null },
    { data: body("COMMITTED", { revision: 7 }), error: null }, { data: body("COMMITTED", { url: "https://other.example.com/" }), error: null },
    { data: { ...body("COMMITTED"), outcome: "MAYBE" }, error: null }]) {
    const s = stub(response);
    assert.deepEqual(await configurePlateDirect(s.client, request), { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" });
    assert.equal(s.calls.length, 1, "sem retry automatico");
  }
  assert.deepEqual(classifyConfigurationData(body("COMMITTED", { id: "56000000-0000-4000-8000-000000000002" }), request).status, "UNKNOWN");
});

test("reconciliacao: reenviar o mesmo pedido apos UNKNOWN resolve por replay", async () => {
  const s = stub(new Error("socket hang up"), { data: body("IDEMPOTENT_REPLAY"), error: null });
  assert.equal((await configurePlateDirect(s.client, request)).status, "UNKNOWN");
  assert.equal((await configurePlateDirect(s.client, request)).status, "CONFIRMED");
  assert.deepEqual(s.calls[0].args, s.calls[1].args);
});
