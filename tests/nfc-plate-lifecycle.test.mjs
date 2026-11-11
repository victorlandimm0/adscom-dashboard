import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activatePlate, activatePlateRpc, classifyActivationData, classifyActivationError, isActivatePlateRequest, newActivationKey,
} from "../src/lib/nfc/plate-lifecycle.ts";

const plateId = "47000000-0000-4000-8000-000000000001";
const transitionId = "67000000-0000-4000-8000-000000000001";
const request = { plateId, expectedStatus: "PREPARED", baseConfigurationRevision: 2, idempotencyKey: "act-k1" };
const body = (outcome, { status = "ACTIVE", plateRevision = 1, revision = 1, from = "PREPARED", cfg = 2, to = "ACTIVE" } = {}) => ({
  outcome,
  plate: { id: plateId, organizationId: "27000000-0000-4000-8000-000000000001", status, lifecycleRevision: plateRevision, configurationRevision: cfg },
  transition: { id: transitionId, lifecycleRevision: revision, fromStatus: from, toStatus: to, configurationId: "c", configurationRevision: cfg },
});
const stub = (...responses) => {
  const calls = [];
  return { calls, client: { rpc: async (fn, args) => { calls.push({ fn, args }); const r = responses.shift(); if (r instanceof Error) throw r; return r; } } };
};

test("pedido: somente estados de origem aprovados, base e chave válidas", () => {
  assert.equal(isActivatePlateRequest(request), true);
  assert.equal(isActivatePlateRequest({ ...request, expectedStatus: "INACTIVE", baseConfigurationRevision: 0 }), true);
  for (const bad of [{ expectedStatus: "ACTIVE" }, { expectedStatus: "prepared" }, { baseConfigurationRevision: -1 }, { baseConfigurationRevision: 1.5 },
    { baseConfigurationRevision: "1" }, { idempotencyKey: "-x" }, { idempotencyKey: "" }, { plateId: "x" }, { plateId: "47000000-0000-4000-8000-00000000000A" }]) {
    assert.equal(isActivatePlateRequest({ ...request, ...bad }), false, JSON.stringify(bad));
  }
  assert.equal(isActivatePlateRequest(null), false);
  assert.match(newActivationKey(), /^act-[0-9a-f-]{36}$/);
  assert.notEqual(newActivationKey(), newActivationKey());
});

test("erros: códigos SQL/PostgREST viram ABORTED; sem código é UNKNOWN", () => {
  for (const [code, reason] of [["42501", "FORBIDDEN"], ["PT409", "STALE_STATE"], ["PT422", "PRECONDITION_FAILED"], ["23505", "IDEMPOTENCY_CONFLICT"],
    ["22023", "INVALID_REQUEST"], ["55000", "ISOLATION_UNAVAILABLE"], ["23514", "INCONSISTENT"], ["40001", "STALE_STATE"], ["PGRST301", "FORBIDDEN"], ["XX000", "TRANSACTION_ABORTED"]]) {
    assert.deepEqual(classifyActivationError({ code }), { status: "ABORTED", reason }, code);
  }
  for (const error of [{}, { code: "" }, { code: null }, { message: "Failed to fetch" }, null]) {
    assert.deepEqual(classifyActivationError(error), { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" });
  }
});

test("resposta: CONFIRMED somente quando coerente com o pedido", () => {
  assert.deepEqual(classifyActivationData(body("COMMITTED"), request),
    { status: "CONFIRMED", outcome: "COMMITTED", transitionId, fromStatus: "PREPARED", lifecycleRevision: 1 });
  // Replay devolve a transição original, mesmo que a placa tenha avançado depois.
  assert.equal(classifyActivationData(body("IDEMPOTENT_REPLAY", { plateRevision: 3 }), request).outcome, "IDEMPOTENT_REPLAY");
  for (const bad of [body("COMMITTED", { status: "PREPARED" }), body("COMMITTED", { plateRevision: 2 }), body("COMMITTED", { from: "INACTIVE" }),
    body("COMMITTED", { cfg: 1 }), body("COMMITTED", { to: "INACTIVE" }), body("COMMITTED", { revision: 0 }), body("OTHER"),
    { ...body("COMMITTED"), plate: { ...body("COMMITTED").plate, id: transitionId } }, null, "ok", { outcome: "COMMITTED" }]) {
    assert.deepEqual(classifyActivationData(bad, request), { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" });
  }
});

test("chamada: uma única RPC, sem retentativa; inválido não chega ao banco", async () => {
  const ok = stub({ data: body("COMMITTED"), error: null });
  assert.equal((await activatePlate(ok.client, request)).status, "CONFIRMED");
  assert.deepEqual(ok.calls, [{ fn: activatePlateRpc, args: { plate_id: plateId, expected_status: "PREPARED", base_configuration_revision: 2, idempotency_key: "act-k1" } }]);
  const lost = stub(new Error("socket hang up"), { data: body("COMMITTED"), error: null });
  assert.deepEqual(await activatePlate(lost.client, request), { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" });
  assert.equal(lost.calls.length, 1, "UNKNOWN nunca dispara retentativa automática");
  const conflict = stub({ data: null, error: { code: "PT409" } });
  assert.deepEqual(await activatePlate(conflict.client, request), { status: "ABORTED", reason: "STALE_STATE" });
  const none = stub();
  assert.deepEqual(await activatePlate(none.client, { ...request, expectedStatus: "ACTIVE" }), { status: "ABORTED", reason: "INVALID_REQUEST" });
  assert.equal(none.calls.length, 0);
});

test("fluxo administrativo: status de interface e revisão revalidada", async () => {
  const flow = await import("../src/lib/nfc/plate-lifecycle-flow.ts");
  const confirmed = (outcome, fromStatus) => ({ status: "CONFIRMED", outcome, transitionId, fromStatus, lifecycleRevision: 1 });
  assert.equal(flow.activationStatusFor(confirmed("COMMITTED", "PREPARED")), "plate-activated");
  assert.equal(flow.activationStatusFor(confirmed("COMMITTED", "INACTIVE")), "plate-reactivated");
  assert.equal(flow.activationStatusFor(confirmed("IDEMPOTENT_REPLAY", "PREPARED")), "activation-replayed");
  for (const [reason, status] of [["STALE_STATE", "activation-stale"], ["PRECONDITION_FAILED", "activation-precondition"],
    ["IDEMPOTENCY_CONFLICT", "activation-key-conflict"], ["FORBIDDEN", "activation-forbidden"], ["INVALID_REQUEST", "activation-invalid"],
    ["ISOLATION_UNAVAILABLE", "activation-failed"], ["INCONSISTENT", "activation-failed"]]) {
    assert.equal(flow.activationStatusFor({ status: "ABORTED", reason }), status, reason);
  }
  for (const [status, message] of Object.entries(flow.activationMessages)) {
    assert.equal(flow.isActivationStatus(status), true);
    assert.equal(message.success, ["plate-activated", "plate-reactivated", "activation-replayed"].includes(status), status);
    assert.doesNotMatch(message.text, /redireciona|encaminha|endereço público/i, "Sem promessa de resolução pública");
  }
  assert.equal(flow.isActivationStatus("toString"), false);
  const review = { plateId, expectedStatus: "INACTIVE", baseConfigurationRevision: 3, idempotencyKey: "act-0b8a3f52-1c2d-4e5f-8a9b-0c1d2e3f4a5b" };
  const asSearch = (query) => Object.fromEntries(new URLSearchParams(query.slice(1)));
  assert.deepEqual(flow.parseActivationReview(asSearch(flow.activationReviewSearch(review))), { ...review, unknown: false });
  assert.deepEqual(flow.parseActivationReview(asSearch(flow.activationReviewSearch(review, true))), { ...review, unknown: true });
  const base = asSearch(flow.activationReviewSearch(review));
  for (const [name, value] of [["activate", "x"], ["from", "ACTIVE"], ["from", "inactive"], ["base", "-1"], ["base", "01"],
    ["base", "99999999999999999"], ["key", "cfg-0b8a3f52-1c2d-4e5f-8a9b-0c1d2e3f4a5b"], ["key", "act-x"], ["key", ""]]) {
    assert.equal(flow.parseActivationReview({ ...base, [name]: value }), null, `${name}=${value}`);
  }
  assert.equal(flow.parseActivationReview({ ...base, key: [review.idempotencyKey, review.idempotencyKey] }), null);
  assert.equal(flow.parseActivationReview({}), null);
});
