import assert from "node:assert/strict";
import { test } from "node:test";
import {
  blockPlate, blockPlateRpc, classifyBlockData, classifyBlockError, isBlockPlateRequest, isUnblockPlateRequest,
  isValidBlockReason, newBlockKey, newUnblockKey, normalizeBlockReason, unblockPlate, unblockPlateRpc,
} from "../src/lib/nfc/plate-blocks.ts";
import {
  blockMessages, blockStatusFor, isBlockStatus, isPendingBlock,
} from "../src/lib/nfc/plate-blocks-flow.ts";

// Caracteres especiais construídos por código (o fonte permanece ASCII, sem invisíveis literais).
const cp = (...points) => String.fromCodePoint(...points);
const NBSP = cp(0xa0), EM = cp(0x2003), LS = cp(0x2028), BOM = cp(0xfeff), RLO = cp(0x202e), ZWSP = cp(0x200b), BEL = cp(7);
const plateId = "48000000-0000-4000-8000-000000000001";
const blockId = "58000000-0000-4000-8000-000000000001";
const reason = "Uso indevido da placa";

test("normalização do motivo: mesmo contrato do banco (pgTAP 008)", () => {
  assert.equal(normalizeBlockReason(`  Uso\t indevido\n\n da placa  `), "Uso indevido da placa");
  assert.equal(normalizeBlockReason(`Ac${cp(0x327)}a${cp(0x303)}o suspeita${NBSP}${EM}detectada`), `A${cp(0xe7)}${cp(0xe3)}o suspeita detectada`);
  assert.equal(normalizeBlockReason(`Linha${LS}separada${BOM}aqui`), "Linha separada aqui");
  assert.equal(normalizeBlockReason("Denuncia: URL https://Ex.com/A?b=1 FALSA"), "Denuncia: URL https://Ex.com/A?b=1 FALSA", "Caixa e conteúdo preservados");
  assert.equal(normalizeBlockReason("         a"), "a");
  for (const value of ["a".repeat(10), "b".repeat(500), reason, `A${cp(0xe7)}${cp(0xe3)}o suspeita detectada`, `Emoji ${cp(0x1f6a8)} conta como um`]) {
    assert.equal(isValidBlockReason(value), true, value);
    assert.equal(normalizeBlockReason(value), value, "Válido já é forma normal");
  }
  assert.equal(isValidBlockReason(`${cp(0x1f6a8)}`.repeat(10)), true, "Comprimento em pontos de código, como char_length");
  for (const bad of ["a".repeat(9), "a".repeat(501), `Motivo com ${BEL} sino`, `Motivo com ${RLO} invertido`, `Motivo com${ZWSP}juncao`,
    " Motivo com espaco", "Motivo  com espaco", `Ac${cp(0x327)}a${cp(0x303)}o suspeita detectada`, `Motivo${NBSP}com nbsp`, null, 10]) {
    assert.equal(isValidBlockReason(bad), false, JSON.stringify(bad));
  }
  // Controles e invisíveis não são removidos: continuam inválidos após normalizar (nada é "consertado").
  assert.equal(isValidBlockReason(normalizeBlockReason(`Motivo com ${RLO} invertido`)), false);
});

test("pedidos: placa, episódio, chave e motivo normalizado válidos", () => {
  const request = { plateId, idempotencyKey: newBlockKey(), reason };
  assert.equal(isBlockPlateRequest(request), true);
  assert.equal(isUnblockPlateRequest({ ...request, expectedBlockId: blockId, idempotencyKey: newUnblockKey() }), true);
  for (const bad of [{ plateId: "x" }, { idempotencyKey: "-x" }, { reason: "curto" }, { reason: ` ${reason}` }]) {
    assert.equal(isBlockPlateRequest({ ...request, ...bad }), false, JSON.stringify(bad));
  }
  assert.equal(isUnblockPlateRequest(request), false, "Desbloqueio exige o episódio");
  assert.equal(isUnblockPlateRequest({ ...request, expectedBlockId: "x" }), false);
  assert.match(newBlockKey(), /^blk-[0-9a-f-]{36}$/);
  assert.match(newUnblockKey(), /^ubk-[0-9a-f-]{36}$/);
});

test("classificação: erros e respostas coerentes com a operação", () => {
  for (const [code, why] of [["42501", "FORBIDDEN"], ["PT409", "STALE_BLOCK"], ["23505", "IDEMPOTENCY_CONFLICT"], ["22023", "INVALID_REQUEST"],
    ["55000", "ISOLATION_UNAVAILABLE"], ["40001", "STALE_BLOCK"], ["23514", "INCONSISTENT"], ["PGRST301", "FORBIDDEN"], ["XX000", "TRANSACTION_ABORTED"]]) {
    assert.deepEqual(classifyBlockError({ code }), { status: "ABORTED", reason: why }, code);
  }
  for (const error of [{}, { code: null }, { message: "Failed to fetch" }, null]) assert.deepEqual(classifyBlockError(error), { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" });
  const body = (outcome, released, id = blockId, plate = plateId) => ({ outcome, block: { id, plateId: plate, released }, plate: { id: plate, status: "ACTIVE" } });
  assert.deepEqual(classifyBlockData(body("COMMITTED", false), { plateId }, "BLOCK"), { status: "CONFIRMED", outcome: "COMMITTED", blockId, released: false });
  assert.equal(classifyBlockData(body("IDEMPOTENT_REPLAY", true), { plateId }, "BLOCK").status, "CONFIRMED", "Replay de bloqueio já encerrado");
  assert.deepEqual(classifyBlockData(body("COMMITTED", true), { plateId, expectedBlockId: blockId }, "UNBLOCK"),
    { status: "CONFIRMED", outcome: "COMMITTED", blockId, released: true });
  for (const [data, request, op] of [[body("COMMITTED", true), { plateId }, "BLOCK"], [body("COMMITTED", false), { plateId, expectedBlockId: blockId }, "UNBLOCK"],
    [body("COMMITTED", true, plateId), { plateId, expectedBlockId: blockId }, "UNBLOCK"], [body("COMMITTED", false, blockId, blockId), { plateId }, "BLOCK"],
    [body("OTHER", false), { plateId }, "BLOCK"], [null, { plateId }, "BLOCK"], [{ outcome: "COMMITTED" }, { plateId }, "BLOCK"]]) {
    assert.deepEqual(classifyBlockData(data, request, op), { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" });
  }
});

test("chamadas: uma única RPC com motivo normalizado; sem retentativa; inválido não chega ao banco", async () => {
  const calls = [];
  const client = (...responses) => ({ rpc: async (fn, args) => { calls.push({ fn, args }); const r = responses.shift(); if (r instanceof Error) throw r; return r; } });
  const key = newBlockKey();
  const ok = await blockPlate(client({ data: { outcome: "COMMITTED", block: { id: blockId, plateId, released: false }, plate: { id: plateId } }, error: null }), { plateId, idempotencyKey: key, reason });
  assert.equal(ok.status, "CONFIRMED");
  assert.deepEqual(calls.at(-1), { fn: blockPlateRpc, args: { plate_id: plateId, idempotency_key: key, reason } });
  const lost = await unblockPlate(client(new Error("socket hang up")), { plateId, expectedBlockId: blockId, idempotencyKey: newUnblockKey(), reason });
  assert.deepEqual(lost, { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" });
  assert.equal(calls.at(-1).fn, unblockPlateRpc);
  const before = calls.length;
  assert.deepEqual(await blockPlate(client(), { plateId, idempotencyKey: key, reason: "curto" }), { status: "ABORTED", reason: "INVALID_REQUEST" });
  assert.equal(calls.length, before, "Motivo inválido não é enviado; UNKNOWN não dispara nova chamada");
});

test("fluxo administrativo: status, mensagens sem motivo e pendência UNKNOWN preservada", () => {
  assert.equal(blockStatusFor({ status: "CONFIRMED", outcome: "COMMITTED", blockId, released: false }, "BLOCK"), "block-applied");
  assert.equal(blockStatusFor({ status: "CONFIRMED", outcome: "COMMITTED", blockId, released: true }, "UNBLOCK"), "block-released");
  assert.equal(blockStatusFor({ status: "CONFIRMED", outcome: "IDEMPOTENT_REPLAY", blockId, released: true }, "UNBLOCK"), "block-replayed");
  for (const [why, status] of [["STALE_BLOCK", "block-stale"], ["IDEMPOTENCY_CONFLICT", "block-key-conflict"], ["FORBIDDEN", "block-forbidden"],
    ["INVALID_REQUEST", "block-invalid"], ["ISOLATION_UNAVAILABLE", "block-failed"]]) {
    assert.equal(blockStatusFor({ status: "ABORTED", reason: why }, "BLOCK"), status);
  }
  for (const [status, message] of Object.entries(blockMessages)) {
    assert.equal(isBlockStatus(status), true);
    assert.equal(message.success, ["block-applied", "block-released", "block-replayed", "destination-block-applied", "destination-block-released"].includes(status), status);
    assert.doesNotMatch(message.text, /redireciona|encaminha/i);
  }
  assert.equal(isBlockStatus("toString"), false);
  const pending = { operation: "UNBLOCK", organizationId: "28000000-0000-4000-8000-000000000001", plateId, expectedBlockId: blockId,
    idempotencyKey: newUnblockKey(), reason: `Encerramento ${cp(0xe9)} ${cp(0x1f6a8)} revisado` };
  const blockPending = { ...pending, operation: "BLOCK", expectedBlockId: null, idempotencyKey: newBlockKey() };
  assert.equal(isPendingBlock(pending), true);
  assert.equal(isPendingBlock(blockPending), true);
  for (const bad of [{ ...pending, idempotencyKey: newBlockKey() }, { ...blockPending, expectedBlockId: blockId }, { ...pending, reason: "curto" },
    { ...pending, operation: "ACTIVATE" }, { ...pending, plateId: "x" }]) {
    assert.equal(isPendingBlock(bad), false, JSON.stringify(bad));
  }
});

test("ativação: PT423 vira BLOCKED e mensagem própria, sem alterar os demais códigos", async () => {
  const { classifyActivationError } = await import("../src/lib/nfc/plate-lifecycle.ts");
  const { activationStatusFor, activationMessages } = await import("../src/lib/nfc/plate-lifecycle-flow.ts");
  assert.deepEqual(classifyActivationError({ code: "PT423" }), { status: "ABORTED", reason: "BLOCKED" });
  assert.deepEqual(classifyActivationError({ code: "PT422" }), { status: "ABORTED", reason: "PRECONDITION_FAILED" });
  assert.deepEqual(classifyActivationError({ code: "PT409" }), { status: "ABORTED", reason: "STALE_STATE" });
  assert.equal(activationStatusFor({ status: "ABORTED", reason: "BLOCKED" }), "activation-blocked");
  assert.equal(activationMessages["activation-blocked"].success, false);
  assert.match(activationMessages["activation-blocked"].text, /bloqueado por segurança/);
});
