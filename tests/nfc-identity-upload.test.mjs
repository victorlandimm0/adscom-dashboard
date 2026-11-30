// M1.7: orquestracao do upload de identidade (autorizacao previa -> processamento -> gravacao pelo gravador -> registro ->
// compensacao). Dependencias externas simuladas; processamento REAL (sharp). Integracao real no harness local.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { logoImageLimits } from "../src/lib/nfc/identity-image.ts";
import { validateProcessingLimits } from "../src/lib/nfc/identity-processing.ts";
import { createUploadGate, identityMasterMaxBytes, identityUploadLimits, uploadIdentityImage } from "../src/lib/nfc/identity-upload.ts";

const org = "2b000000-0000-4000-8000-000000000001";
const user = "1b000000-0000-4000-8000-000000000001";
const asset = "5b000000-0000-4000-8000-000000000001";
const jpeg = (width, height) => sharp({ create: { width, height, channels: 3, background: "#1558c9" } }).jpeg().toBuffer().then((b) => new Uint8Array(b));

function harness(overrides = {}) {
  const calls = [];
  const deps = {
    gate: createUploadGate({ maxGlobal: 2, maxPerUser: 1 }),
    newAssetId: () => asset,
    canManage: async (o) => { calls.push(["canManage", o]); return "YES"; },
    writer: async () => ({
      upload: async (path, bytes, description) => { calls.push(["upload", path, bytes, description]); return true; },
      remove: async (path) => { calls.push(["remove", path]); return true; },
    }),
    register: async (o, a) => { calls.push(["register", o, a]); return { ok: true, asset: { id: a, organizationId: o, format: "webp", width: 1, height: 1 } }; },
    ...overrides,
  };
  return { deps, calls, names: () => calls.map((c) => c[0]) };
}

test("limites adotados: entrada = limites aprovados do logotipo; mestres WebP 82 de 1024 (foto) e 2560 (capa)", () => {
  for (const kind of ["PROFILE", "COVER"]) {
    const limits = identityUploadLimits[kind];
    assert.ok(validateProcessingLimits(limits), kind);
    assert.equal(limits.maxInputBytes, logoImageLimits.maxBytes);
    assert.equal(limits.maxInputDimension, logoImageLimits.maxDimension);
    assert.equal(limits.maxInputPixels, logoImageLimits.maxDimension * logoImageLimits.maxDimension);
    assert.deepEqual(limits.output, { format: "webp", quality: 82 });
  }
  assert.equal(identityUploadLimits.PROFILE.masterMaxDimension, 1024);
  assert.equal(identityUploadLimits.COVER.masterMaxDimension, 2560);
  assert.equal(identityMasterMaxBytes, 5 * 1024 * 1024);
  assert.ok(Object.isFrozen(identityUploadLimits) && Object.isFrozen(identityUploadLimits.COVER));
});

test("sucesso: grava SOMENTE a mestre processada, sem upsert, com descricao do conteudo real, e registra", async () => {
  const { deps, calls, names } = harness();
  const result = await uploadIdentityImage(deps, { userId: user, organizationId: org, kind: "PROFILE", file: await jpeg(3000, 2000) });
  assert.equal(result.status, "CONFIRMED");
  assert.deepEqual(names(), ["canManage", "upload", "register"]);
  const [, path, bytes, description] = calls[1];
  assert.equal(path, `${org}/${asset}/master.webp`);
  const meta = await sharp(Buffer.from(bytes)).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ["webp", 1024, 683]);
  assert.deepEqual(description, { sha256: createHash("sha256").update(bytes).digest("hex"), md5: createHash("md5").update(bytes).digest("hex"),
    bytes: bytes.length, width: 1024, height: 683 });
  assert.deepEqual(calls[2], ["register", org, asset]);
});

test("pedido invalido nao toca autorizacao, processamento nem Storage", async () => {
  for (const request of [
    { userId: user, organizationId: "x", kind: "PROFILE", file: new Uint8Array(1) },
    { userId: user, organizationId: org, kind: "LOGO", file: new Uint8Array(1) },
    { userId: "", organizationId: org, kind: "COVER", file: new Uint8Array(1) },
    { userId: user, organizationId: org, kind: "COVER", file: "texto" },
  ]) {
    const { deps, names } = harness();
    assert.deepEqual(await uploadIdentityImage(deps, request), { status: "REJECTED", reason: "INVALID_REQUEST" });
    assert.deepEqual(names(), []);
  }
});

test("sem autorizacao previa (ou banco indisponivel): nada e processado nem gravado", async () => {
  for (const [answer, reason] of [["NO", "FORBIDDEN"], ["UNAVAILABLE", "UNAVAILABLE"]]) {
    const { deps, names } = harness({ canManage: async () => answer, writer: async () => assert.fail("gravador nao deveria ser usado") });
    assert.deepEqual(await uploadIdentityImage(deps, { userId: user, organizationId: org, kind: "COVER", file: await jpeg(10, 10) }), { status: "ABORTED", reason });
    assert.deepEqual(names(), []);
  }
});

test("imagem recusada pelo processamento: nada e gravado", async () => {
  const tooBig = await sharp({ create: { width: 4097, height: 8, channels: 3, background: "#000" } }).png().toBuffer();
  for (const [file, reason] of [[new Uint8Array([1, 2, 3, 4]), "UNSUPPORTED_FORMAT"], [new Uint8Array(tooBig), "DIMENSIONS_TOO_LARGE"],
    [new Uint8Array(5 * 1024 * 1024 + 1), "FILE_TOO_LARGE"]]) {
    const { deps, names } = harness();
    assert.deepEqual(await uploadIdentityImage(deps, { userId: user, organizationId: org, kind: "COVER", file }), { status: "REJECTED", reason });
    assert.deepEqual(names(), ["canManage"]);
  }
});

test("mestre acima do teto de saida e recusada antes do Storage", async () => {
  const { deps, names } = harness({ process: async () => ({ ok: true, bytes: new Uint8Array(identityMasterMaxBytes + 1), format: "webp", width: 1, height: 1, sha256: "a".repeat(64) }) });
  assert.deepEqual(await uploadIdentityImage(deps, { userId: user, organizationId: org, kind: "COVER", file: await jpeg(10, 10) }), { status: "REJECTED", reason: "OUTPUT_TOO_LARGE" });
  assert.deepEqual(names(), ["canManage"]);
});

test("gravador indisponivel ou gravacao falha: nada registrado, sem compensacao necessaria", async () => {
  const unavailable = harness({ writer: async () => null });
  assert.deepEqual(await uploadIdentityImage(unavailable.deps, { userId: user, organizationId: org, kind: "PROFILE", file: await jpeg(10, 10) }),
    { status: "ABORTED", reason: "UNAVAILABLE" });
  const failing = harness({ writer: async () => ({ upload: async () => false, remove: async () => assert.fail("nada a remover") }) });
  assert.deepEqual(await uploadIdentityImage(failing.deps, { userId: user, organizationId: org, kind: "PROFILE", file: await jpeg(10, 10) }),
    { status: "ABORTED", reason: "UNAVAILABLE" });
  assert.deepEqual(failing.names(), ["canManage"]);
});

test("registro recusado ou sem resposta: compensacao apaga o objeto do gravador", async () => {
  for (const [register, reason] of [
    [async () => ({ ok: false, code: "42501" }), "FORBIDDEN"],
    [async () => ({ ok: false, code: "PT409" }), "CONFLICT"],
    [async () => ({ ok: false, code: "40001" }), "CONFLICT"],
    [async () => ({ ok: false, code: "22023" }), "UNAVAILABLE"],
    [async () => { throw new Error("rede"); }, "UNAVAILABLE"],
  ]) {
    const { deps, calls, names } = harness({ register });
    assert.deepEqual(await uploadIdentityImage(deps, { userId: user, organizationId: org, kind: "PROFILE", file: await jpeg(10, 10) }),
      { status: "ABORTED", reason, compensated: true });
    assert.deepEqual(names(), ["canManage", "upload", "remove"]);
    assert.equal(calls[2][1], `${org}/${asset}/master.webp`);
  }
  const { deps } = harness({ register: async () => ({ ok: false, code: "42501" }),
    writer: async () => ({ upload: async () => true, remove: async () => false }) });
  assert.deepEqual(await uploadIdentityImage(deps, { userId: user, organizationId: org, kind: "PROFILE", file: await jpeg(10, 10) }),
    { status: "ABORTED", reason: "FORBIDDEN", compensated: false });
});

test("concorrencia: 1 upload por usuario e teto global; vagas liberadas ao fim, inclusive em erro", async () => {
  const gate = createUploadGate({ maxGlobal: 2, maxPerUser: 1 });
  let releaseRegister;
  const blocked = new Promise((resolve) => { releaseRegister = resolve; });
  const slow = harness({ gate, register: async (o, a) => { await blocked; return { ok: true, asset: { id: a, organizationId: o, format: "webp", width: 1, height: 1 } }; } });
  const file = await jpeg(10, 10);
  const first = uploadIdentityImage(slow.deps, { userId: user, organizationId: org, kind: "PROFILE", file });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(await uploadIdentityImage(slow.deps, { userId: user, organizationId: org, kind: "PROFILE", file }), { status: "ABORTED", reason: "BUSY" });
  const other = "1b000000-0000-4000-8000-000000000002";
  const second = uploadIdentityImage(slow.deps, { userId: other, organizationId: org, kind: "PROFILE", file });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(await uploadIdentityImage(slow.deps, { userId: "1b000000-0000-4000-8000-000000000003", organizationId: org, kind: "PROFILE", file }),
    { status: "ABORTED", reason: "BUSY" });
  releaseRegister();
  assert.equal((await first).status, "CONFIRMED");
  assert.equal((await second).status, "CONFIRMED");
  const crashing = harness({ gate, canManage: async () => { throw new Error("falha"); } });
  assert.deepEqual(await uploadIdentityImage(crashing.deps, { userId: user, organizationId: org, kind: "PROFILE", file }), { status: "ABORTED", reason: "UNAVAILABLE" });
  assert.equal((await uploadIdentityImage(harness({ gate }).deps, { userId: user, organizationId: org, kind: "PROFILE", file })).status, "CONFIRMED");
});
