import assert from "node:assert/strict";
import { test } from "node:test";
import { codeSearchToken, likePattern, MAX_QUERY, PAGE_SIZE, parsePlateListParams, plateListHref, statusFor } from "../src/lib/nfc/plate-list-params.ts";

const defaults = { estado: "todas", semDestino: false, q: "", pagina: 1 };

test("Lista de placas: sem parâmetros usa os padrões e 25 por página", () => {
  assert.deepEqual(parsePlateListParams({}), defaults);
  assert.equal(PAGE_SIZE, 25);
});

test("Lista de placas: valores inválidos ou repetidos voltam ao padrão", () => {
  assert.deepEqual(parsePlateListParams({ estado: "ACTIVE", destino: "x", pagina: "abc" }), defaults);
  assert.deepEqual(parsePlateListParams({ estado: ["ativas", "inativas"], pagina: ["2", "3"] }), defaults);
  for (const pagina of ["0", "-3", "1.5", "1e3", " 2", "99999999999999999999"]) {
    assert.equal(parsePlateListParams({ pagina }).pagina, 1, pagina);
  }
});

test("Lista de placas: filtros válidos e combináveis", () => {
  assert.deepEqual(parsePlateListParams({ estado: "preparadas", destino: "sem", q: "  varanda ", pagina: "3" }),
    { estado: "preparadas", semDestino: true, q: "varanda", pagina: 3 });
  assert.equal(statusFor("ativas"), "ACTIVE");
  assert.equal(statusFor("preparadas"), "PREPARED");
  assert.equal(statusFor("inativas"), "INACTIVE");
  assert.equal(statusFor("todas"), null);
});

test("Lista de placas: busca aparada, sem quebras de linha e limitada", () => {
  assert.equal(parsePlateListParams({ q: `a${"b".repeat(200)}` }).q.length, MAX_QUERY);
  assert.equal(parsePlateListParams({ q: "sala\nprincipal\t" }).q, "sala principal");
});

test("Lista de placas: links omitem padrões, nunca usam status e voltam à página 1 ao mudar filtro", () => {
  assert.equal(plateListHref({}), "/app/nfc");
  const base = { estado: "ativas", semDestino: true, q: "a b", pagina: 4 };
  assert.equal(plateListHref({ pagina: 2 }, base), "/app/nfc?estado=ativas&destino=sem&q=a+b&pagina=2");
  assert.equal(plateListHref({ estado: "inativas" }, base), "/app/nfc?estado=inativas&destino=sem&q=a+b");
  assert.equal(plateListHref({ q: "" }, base), "/app/nfc?estado=ativas&destino=sem");
  assert.ok(!plateListHref({ pagina: 2 }, base).includes("status="));
});

test("Lista de placas: busca por código aceita só caracteres de código e escapa o curinga _", () => {
  assert.equal(codeSearchToken("AbC-12_x"), "AbC-12\\_x");
  for (const value of ["", "a,b", "a(b", "a%b", "varanda principal", "ção", "a.b"]) assert.equal(codeSearchToken(value), null, value);
});

test("Lista de placas: padrão LIKE escapa barra, % e _", () => {
  assert.equal(likePattern("50%_off\\x"), "%50\\%\\_off\\\\x%");
  assert.equal(likePattern("Varanda"), "%Varanda%");
});
