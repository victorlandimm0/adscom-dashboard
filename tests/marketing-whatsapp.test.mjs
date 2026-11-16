import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeWhatsappNumber, whatsappHref } from "../src/lib/marketing/whatsapp.ts";

test("WhatsApp: sem número configurado não gera link", () => {
  assert.equal(whatsappHref(undefined), null);
  assert.equal(whatsappHref(""), null);
  assert.equal(whatsappHref("   "), null);
});

test("WhatsApp: rejeita formatos incompletos ou fora do padrão de celular brasileiro", () => {
  for (const value of ["[CONTATO A DEFINIR]", "11999999999", "551199999999", "5500912345678", "5511812345678", "55119123456789", "abc"]) {
    assert.equal(normalizeWhatsappNumber(value), null, value);
  }
});

test("WhatsApp: aceita celular completo com ou sem formatação e gera link wa.me com mensagem", () => {
  assert.equal(normalizeWhatsappNumber("+55 (61) 91234-5678"), "5561912345678");
  const href = whatsappHref("5561912345678");
  assert.ok(href?.startsWith("https://wa.me/5561912345678?text="));
  assert.ok(href?.includes(encodeURIComponent("ADSCOM NFC")));
});
