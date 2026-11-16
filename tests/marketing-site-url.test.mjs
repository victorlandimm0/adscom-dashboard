import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSiteUrl } from "../src/lib/marketing/site-url.ts";

test("Site: sem endereço configurado não gera URL", () => {
  for (const value of [undefined, "", "   "]) assert.equal(parseSiteUrl(value), null);
});

test("Site: aceita só a origem HTTPS (e HTTP local) e normaliza a barra final", () => {
  assert.equal(parseSiteUrl("https://exemplo.test")?.href, "https://exemplo.test/");
  assert.equal(parseSiteUrl("https://exemplo.test/")?.href, "https://exemplo.test/");
  assert.equal(parseSiteUrl("http://localhost:3000")?.href, "http://localhost:3000/");
});

test("Site: recusa HTTP remoto, caminhos, consultas, credenciais e valores inválidos", () => {
  for (const value of ["http://exemplo.test", "https://exemplo.test/app", "https://exemplo.test/?a=1", "https://exemplo.test/#x", "https://u:p@exemplo.test", "ftp://exemplo.test", "exemplo.test", "[DOMÍNIO A DEFINIR]"]) {
    assert.equal(parseSiteUrl(value), null, value);
  }
});
