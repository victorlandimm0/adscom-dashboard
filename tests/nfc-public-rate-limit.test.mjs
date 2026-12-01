import test from "node:test";
import assert from "node:assert/strict";
import { clientAddress, createPublicRequestGate, createScanGuard, defaultPublicLimits, tooManyRequestsResponse } from "../src/lib/nfc/public-rate-limit.ts";

const slow = 0.0001; // praticamente sem reposição, para o teste não depender do relógio
const tiny = (client, plate, global) => ({
  client: { capacity: client, refillPerSecond: slow }, plate: { capacity: plate, refillPerSecond: slow }, global: { capacity: global, refillPerSecond: slow },
});
const config = (page) => ({ page, image: page, scan: { maxDistinct: 3, windowMs: 60_000, maxClients: 10 } });
const headers = (value) => ({ get: (name) => (name.toLowerCase() === "x-forwarded-for" ? value : null) });
const trust = (extra = {}) => ({ NFC_TRUST_FORWARDED_FOR: "1", ...extra });

test("Endereço do cliente: sem confiança explícita no proxy, o cabeçalho é ignorado", () => {
  assert.equal(clientAddress(headers("203.0.113.9"), {}), null);
  assert.equal(clientAddress(headers("203.0.113.9"), { NFC_TRUST_FORWARDED_FOR: "0" }), null);
  assert.equal(clientAddress(headers(null), trust()), null);
});

test("Endereço do cliente: usa a entrada do proxy confiável (hops a partir do fim), nunca a primeira forjável", () => {
  assert.equal(clientAddress(headers("203.0.113.9"), trust()), "203.0.113.9");
  assert.equal(clientAddress(headers("1.1.1.1, 203.0.113.9"), trust()), "203.0.113.9"); // cliente tentou forjar 1.1.1.1
  assert.equal(clientAddress(headers("1.1.1.1, 203.0.113.9, 10.0.0.1"), trust({ NFC_TRUSTED_PROXY_HOPS: "2" })), "203.0.113.9");
  assert.equal(clientAddress(headers("203.0.113.9"), trust({ NFC_TRUSTED_PROXY_HOPS: "2" })), null); // cadeia mais curta que o esperado
});

test("Endereço do cliente: valores inválidos ou excessivos viram null; IPv6 agrupa por /64; IPv4 embutido usa o IPv4", () => {
  for (const bad of ["", "zzz", "999.1.1.1", "1.2.3", "1:2:3", "::1::2", "gggg::1", "x".repeat(600)]) assert.equal(clientAddress(headers(bad), trust()), null, bad);
  const a = clientAddress(headers("2001:db8:abcd:12::1"), trust());
  const b = clientAddress(headers("2001:DB8:ABCD:12:ffff:0:0:2"), trust());
  const c = clientAddress(headers("2001:db8:abcd:13::1"), trust());
  assert.equal(a, "v6:2001:db8:abcd:12");
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.equal(clientAddress(headers("::ffff:203.0.113.9"), trust()), "203.0.113.9");
  assert.equal(clientAddress(headers("[2001:db8::1]"), trust()), "v6:2001:db8:0:0");
});

test("Limite por placa: esgota o balde e devolve Retry-After, sem afetar outra placa", () => {
  const gate = createPublicRequestGate(config(tiny(100, 3, 100)));
  const t = 1_000;
  for (let i = 0; i < 3; i++) assert.deepEqual(gate.check("page", "placaAAAAAAAAAAAAAAAAAA", null, t), { allowed: true });
  const blocked = gate.check("page", "placaAAAAAAAAAAAAAAAAAA", null, t);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.scope, "plate");
  assert.ok(blocked.retryAfter >= 1);
  assert.deepEqual(gate.check("page", "placaBBBBBBBBBBBBBBBBBB", null, t), { allowed: true });
});

test("Sem endereço confiável o limite por cliente fica desligado (nunca um balde único para todos)", () => {
  const gate = createPublicRequestGate(config(tiny(1, 100, 100)));
  for (let i = 0; i < 20; i++) assert.equal(gate.check("page", `codigo${i}`.padEnd(22, "x"), null, 5).allowed, true);
});

test("Cliente que inunda é barrado pelo próprio balde e NÃO gasta as fichas globais dos demais", () => {
  const gate = createPublicRequestGate(config(tiny(2, 100, 3)));
  const t = 10_000;
  assert.equal(gate.check("page", "aaaaaaaaaaaaaaaaaaaaaa", "198.51.100.1", t).allowed, true);
  assert.equal(gate.check("page", "aaaaaaaaaaaaaaaaaaaaaa", "198.51.100.1", t).allowed, true);
  for (let i = 0; i < 50; i++) {
    const verdict = gate.check("page", "aaaaaaaaaaaaaaaaaaaaaa", "198.51.100.1", t);
    assert.equal(verdict.allowed, false);
    assert.equal(verdict.scope, "client");
  }
  // Foram gastas 2 das 3 fichas globais: sobra 1 para outro cliente, e só depois o global esgota.
  assert.equal(gate.check("page", "bbbbbbbbbbbbbbbbbbbbbb", "198.51.100.2", t).allowed, true);
  const last = gate.check("page", "cccccccccccccccccccccc", "198.51.100.3", t);
  assert.equal(last.allowed, false);
  assert.equal(last.scope, "global");
});

test("Varredura: códigos distintos inexistentes bloqueiam o cliente; repetir o mesmo código morto não", () => {
  const gate = createPublicRequestGate(config(tiny(1000, 1000, 1000)));
  const t = 50_000;
  for (let i = 0; i < 100; i++) gate.recordMiss("198.51.100.7", "placaDesativadaNoBalcao", t);
  assert.equal(gate.check("page", "placaDesativadaNoBalcao", "198.51.100.7", t).allowed, true);
  for (const code of ["a1", "b2", "c3"]) gate.recordMiss("198.51.100.8", code, t);
  const blocked = gate.check("page", "qualquerOutra", "198.51.100.8", t);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.scope, "scan");
  assert.ok(blocked.retryAfter > 0 && blocked.retryAfter <= 60);
  assert.equal(gate.check("page", "qualquerOutra", "198.51.100.9", t).allowed, true); // outro cliente segue normal
  assert.equal(gate.check("page", "qualquerOutra", "198.51.100.8", t + 61_000).allowed, true); // janela expirou
});

test("Guarda de varredura: memória limitada (clientes e códigos por cliente)", () => {
  const guard = createScanGuard({ maxDistinct: 3, windowMs: 1000, maxClients: 2 });
  for (const client of ["c1", "c2", "c3"]) for (const code of ["a", "b", "c", "d", "e"]) guard.record(client, code, 0);
  assert.equal(guard.isBlocked("c1", 0).blocked, false); // c1 foi descartado ao entrar c3
  assert.equal(guard.isBlocked("c2", 0).blocked, true);
  assert.equal(guard.isBlocked("c3", 0).blocked, true);
});

test("Os limites padrão deixam passar uso legítimo intenso (estabelecimento com muitos clientes no mesmo Wi-Fi)", () => {
  const gate = createPublicRequestGate(defaultPublicLimits);
  const wifi = "203.0.113.50";
  // 100 clientes tocando a mesma placa em 1 minuto, todos pelo mesmo IP: 1 requisição a cada 600 ms.
  let t = 0;
  for (let i = 0; i < 100; i++) { t += 600; assert.equal(gate.check("page", "placaDoBalcaoXXXXXXXXXX", wifi, t).allowed, true, `visita ${i}`); }
  // E cada visita ainda carrega 2 imagens.
  for (let i = 0; i < 200; i++) { t += 300; assert.equal(gate.check("image", "placaDoBalcaoXXXXXXXXXX", wifi, t).allowed, true, `imagem ${i}`); }
});

test("Limite padrão trava um cliente automatizado (rajada de 1000 em 1 segundo)", () => {
  const gate = createPublicRequestGate(defaultPublicLimits);
  let allowed = 0;
  for (let i = 0; i < 1000; i++) if (gate.check("page", "placaDoBalcaoXXXXXXXXXX", "198.51.100.99", 1_000 + i).allowed) allowed++;
  assert.ok(allowed <= 125 + 4, `permitidas: ${allowed}`);
});

test("429 neutro: sem cache, com Retry-After inteiro, sem corpo em HEAD e nas imagens", async () => {
  const page = tooManyRequestsResponse("GET", 2.2);
  assert.equal(page.status, 429);
  assert.equal(page.headers.get("Retry-After"), "3");
  assert.equal(page.headers.get("Cache-Control"), "no-store");
  assert.match(page.headers.get("Content-Type"), /text\/html/);
  assert.match(await page.text(), /Muitas tentativas/);
  const head = tooManyRequestsResponse("HEAD", 1);
  assert.equal(head.status, 429);
  assert.equal(await head.text(), "");
  const image = tooManyRequestsResponse("GET", 5, "image");
  assert.equal(image.status, 429);
  assert.equal(await image.text(), "");
  assert.equal(image.headers.get("Retry-After"), "5");
  assert.equal(page.headers.get("Set-Cookie"), null);
});
