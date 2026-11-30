// M3.1: entrega publica da imagem de identidade (dependencias simuladas). Autorizacao a CADA pedido (inclusive 304),
// 404 neutro, 503 neutro em falha de banco/Storage/integridade, HEAD igual ao GET sem corpo, cabecalhos restritivos.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { etagMatches, parseImageFile, readResolvedImage, serveIdentityImage } from "../src/lib/nfc/public-identity-image.ts";

const code = "abcdefghijklmnopqrstuQ";
const bytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4]);
const sha = createHash("sha256").update(bytes).digest("hex");
const version = sha.slice(0, 16);
const object = "2b300000-0000-4000-8000-000000000001/5b300000-0000-4000-8000-0000000000a3/master.webp";
const resolved = { object, format: "webp", sha256: sha };

function deps(overrides = {}) {
  const calls = { resolve: [], read: [] };
  return { calls, deps: {
    resolve: async (c, part, v) => { calls.resolve.push([c, part, v]); return { status: "OK", image: resolved }; },
    read: async (o) => { calls.read.push(o); return bytes; },
    ...overrides,
  } };
}
const request = (extra = {}) => ({ code, file: `perfil-${version}.webp`, method: "GET", ifNoneMatch: null, ...extra });
const restrictive = (response) => {
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("cross-origin-resource-policy"), "same-origin");
  assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.match(response.headers.get("content-security-policy"), /default-src 'none'.*sandbox/);
  assert.equal(response.headers.get("set-cookie"), null);
};

test("nome do arquivo: perfil|capa + versao de 16 hex + .webp; qualquer outra forma e recusada", () => {
  assert.deepEqual(parseImageFile(`perfil-${version}.webp`), { part: "PROFILE", version });
  assert.deepEqual(parseImageFile(`capa-${version}.webp`), { part: "COVER", version });
  for (const bad of [`logo-${version}.webp`, `perfil-${version}.png`, `perfil-${version.toUpperCase()}.webp`, `perfil-${version}0.webp`,
    "perfil-abc.webp", `perfil-${version}.webp/x`, `../perfil-${version}.webp`, "", null]) assert.equal(parseImageFile(bad), null, String(bad));
});

test("resposta do banco validada: caminho no padrao, WebP, sha256 coerente com a versao pedida", () => {
  assert.deepEqual(readResolvedImage(resolved, version), resolved);
  for (const bad of [null, { ...resolved, object: "../x/master.webp" }, { ...resolved, format: "png" }, { ...resolved, sha256: "a".repeat(64) },
    { ...resolved, extra: 1 }, { ...resolved, object: `${object}?x` }]) assert.equal(readResolvedImage(bad, version), null, JSON.stringify(bad));
});

test("ETag: forte, listas, fraco e *", () => {
  const etag = `"${version}"`;
  assert.equal(etagMatches(etag, etag), true);
  assert.equal(etagMatches(`"x", ${etag}`, etag), true);
  assert.equal(etagMatches(`W/${etag}`, etag), true);
  assert.equal(etagMatches("*", etag), true);
  assert.equal(etagMatches(`"${"0".repeat(16)}"`, etag), false);
  assert.equal(etagMatches(null, etag), false);
});

test("200: bytes conferidos, sem cache compartilhado, ETag e cabecalhos restritivos", async () => {
  const { deps: d, calls } = deps();
  const response = await serveIdentityImage(d, request());
  assert.equal(response.status, 200);
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
  assert.equal(response.headers.get("content-type"), "image/webp");
  assert.equal(response.headers.get("cache-control"), "private, no-cache, must-revalidate");
  assert.equal(response.headers.get("etag"), `"${version}"`);
  assert.equal(response.headers.get("content-length"), String(bytes.length));
  restrictive(response);
  assert.deepEqual(calls.resolve, [[code, "PROFILE", version]]);
  assert.ok(!JSON.stringify([...response.headers]).includes(object), "caminho nunca sai");
});

test("HEAD: mesmas verificacoes e cabecalhos do GET, sem corpo", async () => {
  const { deps: d, calls } = deps();
  const response = await serveIdentityImage(d, request({ method: "HEAD" }));
  assert.equal(response.status, 200);
  assert.equal((await response.arrayBuffer()).byteLength, 0);
  assert.equal(response.headers.get("content-length"), String(bytes.length));
  assert.equal(calls.resolve.length, 1);
  assert.equal(calls.read.length, 1, "HEAD tambem confere o objeto");
});

test("304 somente DEPOIS da autorizacao; sem acesso ao Storage", async () => {
  const { deps: d, calls } = deps();
  const response = await serveIdentityImage(d, request({ ifNoneMatch: `"${version}"` }));
  assert.equal(response.status, 304);
  assert.equal(response.headers.get("etag"), `"${version}"`);
  assert.equal(response.headers.get("cache-control"), "private, no-cache, must-revalidate");
  assert.equal(calls.resolve.length, 1, "autorizacao consultada");
  assert.equal(calls.read.length, 0);
  const denied = deps({ resolve: async () => ({ status: "NONE" }) });
  const revoked = await serveIdentityImage(denied.deps, request({ ifNoneMatch: `"${version}"` }));
  assert.equal(revoked.status, 404, "ETag valido nunca contorna a autorizacao");
  const head304 = await serveIdentityImage(d, request({ method: "HEAD", ifNoneMatch: "*" }));
  assert.equal(head304.status, 304);
});

test("404 neutro: codigo/arquivo invalidos (sem banco), sem autorizacao; corpo e cabecalhos iguais", async () => {
  const { deps: d, calls } = deps();
  const responses = [await serveIdentityImage(d, request({ code: "curto" })), await serveIdentityImage(d, request({ file: "logo.webp" }))];
  assert.equal(calls.resolve.length, 0, "malformado nao consulta o banco");
  responses.push(await serveIdentityImage(deps({ resolve: async () => ({ status: "NONE" }) }).deps, request()));
  for (const response of responses) {
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal((await response.arrayBuffer()).byteLength, 0);
    restrictive(response);
  }
});

test("503 neutro: banco indisponivel, Storage indisponivel ou lancando, conteudo divergente do registrado", async () => {
  for (const overrides of [
    { resolve: async () => ({ status: "ERROR" }) },
    { resolve: async () => { throw new Error("pool"); } },
    { read: async () => null },
    { read: async () => { throw new Error("storage"); } },
    { read: async () => new Uint8Array([9, 9, 9]) },
  ]) {
    const response = await serveIdentityImage(deps(overrides).deps, request());
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal((await response.arrayBuffer()).byteLength, 0);
    restrictive(response);
  }
});

test("revogacao ENTRE a autorizacao e a leitura do Storage: reautoriza e devolve 404 (nunca 503 nem bytes antigos)", async () => {
  let call = 0;
  const raced = deps({ resolve: async () => (++call === 1 ? { status: "OK", image: resolved } : { status: "NONE" }), read: async () => null });
  const response = await serveIdentityImage(raced.deps, request());
  assert.equal(response.status, 404);
  assert.equal(call, 2, "autorizacao reconsultada apos a falha de leitura");
  // Falha real do Storage (ainda autorizado): 503, com a mesma reautorizacao.
  const failing = deps({ read: async () => null });
  assert.equal((await serveIdentityImage(failing.deps, request())).status, 503);
  assert.equal(failing.calls.resolve.length, 2);
});
