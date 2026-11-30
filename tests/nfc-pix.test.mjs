import assert from "node:assert/strict";
import test from "node:test";
import { crc16CcittFalse, normalizePixKey, normalizePixMerchantText, normalizePixRecipient, parsePixAmount,
  pixMaxAmountCents, PixValidationError, serializePixBrCode, validatePixAmountCents } from "../src/lib/nfc/pix.ts";

// Exemplo publico ficticio BCB MPI 2.10.0 §2.6.3; nao consultar DICT ou pagar.
const recipient = { keyType: "EVP", key: "123e4567-e12b-12d1-a456-426655440000", merchantName: "Fulano de Tal", merchantCity: "BRASILIA" };
const official = "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D";
const invalid = (fn, field) => assert.throws(fn, error => error instanceof PixValidationError && error.field === field);

// Parser de teste independente do serializador: verifica fronteiras e duplicatas.
function fields(payload) {
  const result = new Map();
  for (let offset = 0; offset < payload.length;) {
    const id = payload.slice(offset, offset + 2);
    const lengthText = payload.slice(offset + 2, offset + 4);
    assert.match(id, /^\d{2}$/);
    assert.match(lengthText, /^\d{2}$/);
    const end = offset + 4 + Number(lengthText);
    assert.ok(end <= payload.length);
    assert.equal(result.has(id), false);
    result.set(id, payload.slice(offset + 4, end));
    offset = end;
  }
  return result;
}

test("Pix: vetor oficial BCB, igualdade integral e CRC conhecido", () => {
  assert.equal(serializePixBrCode(recipient), official);
  assert.equal(serializePixBrCode(recipient, null), official);
  assert.equal(crc16CcittFalse(new TextEncoder().encode("123456789")), "29B1");
  assert.equal(crc16CcittFalse(new Uint8Array()), "FFFF");
  assert.equal(crc16CcittFalse(new TextEncoder().encode(official.slice(0, -4))), "1D3D");
});

test("Pix: CPF com DV, mascara exata e zeros iniciais", () => {
  assert.equal(normalizePixKey("CPF", " 529.982.247-25 "), "52998224725");
  assert.equal(normalizePixKey("CPF", "01234567890"), "01234567890");
  for (const key of ["52998224724", "52998224715", "5299822472", "529-982-24725", "529 98224725", ...Array.from({length: 10}, (_, n) => String(n).repeat(11))]) invalid(() => normalizePixKey("CPF", key), "key");
});

test("Pix: CNPJ numerico e vetor alfanumerico da Receita (ASCII menos 48)", () => {
  assert.equal(normalizePixKey("CNPJ", "00.000.000/0001-91"), "00000000000191");
  assert.equal(normalizePixKey("CNPJ", " 12.abc.345/01de-35 "), "12ABC34501DE35");
  assert.equal(normalizePixKey("CNPJ", "12ABC34501DE35"), "12ABC34501DE35");
  for (const key of ["12ABC34501DE34", "12ABC34501DE25", "12ABC34501DEAA", "00000000000000", "12ABC34501DÉ35", "12 ABC34501DE35", "12.ABC345/01DE-35"]) invalid(() => normalizePixKey("CNPJ", key), "key");
});

test("Pix: e-mail segue regex DICT, minusculas e teto 77", () => {
  assert.equal(normalizePixKey("EMAIL", " Teste+PIX@Example.COM "), "teste+pix@example.com");
  const maximum = "a".repeat(65) + "@example.com";
  assert.equal(maximum.length, 77);
  assert.equal(normalizePixKey("EMAIL", maximum), maximum);
  for (const key of ["a" + maximum, "a@-example.com", "a@example-.com", "a@exa_mple.com", "a@@example.com", "á@example.com", "a b@example.com", "a@example.com\n", "a@" + "a".repeat(64)]) invalid(() => normalizePixKey("EMAIL", key), "key");
});

test("Pix: EVP canonico preserva hifens, sem impor v4 ao vetor BCB", () => {
  assert.equal(normalizePixKey("EVP", recipient.key.toUpperCase()), recipient.key);
  for (const key of [recipient.key.replaceAll("-", ""), recipient.key + "0", recipient.key.replace("a456", "z456"), `{${recipient.key}}`]) invalid(() => normalizePixKey("EVP", key), "key");
  invalid(() => normalizePixKey("PHONE", "+5511999999999"), "keyType");
});

test("Pix: chaves recusam tipos errados, controles e caracteres invisiveis", () => {
  for (const type of ["CPF", "CNPJ", "EMAIL", "EVP"]) {
    for (const key of [null, undefined, 42, {}, [], "", " ", "\t" + recipient.key, recipient.key + "\u200b", "a".repeat(257)]) invalid(() => normalizePixKey(type, key), "key");
  }
});

test("Pix: nome/cidade normalizados explicitamente sem truncamento", () => {
  assert.equal(normalizePixMerchantText("  Café   São José  ", "merchantName"), "Cafe Sao Jose");
  assert.equal(normalizePixMerchantText("Sa\u0303o Paulo", "merchantCity"), "Sao Paulo");
  assert.equal(normalizePixMerchantText("A".repeat(25), "merchantName"), "A".repeat(25));
  assert.equal(normalizePixMerchantText("A".repeat(15), "merchantCity"), "A".repeat(15));
  invalid(() => normalizePixMerchantText("A".repeat(26), "merchantName"), "merchantName");
  invalid(() => normalizePixMerchantText("A".repeat(16), "merchantCity"), "merchantCity");
  for (const field of ["merchantName", "merchantCity"]) {
    for (const text of [null, undefined, 42, "", "  ", "A\nB", "A\tB", "A\u0000B", "A\u200bB", "A\u202eB", "A😀", "東京", "A\ud800", "A".repeat(257)]) invalid(() => normalizePixMerchantText(text, field), field);
  }
});

test("Pix: contrato fechado, imutabilidade e revalidacao no serializador", () => {
  const input = Object.freeze({ ...recipient, merchantName: "  Café  " });
  assert.equal(normalizePixRecipient(input).merchantName, "Cafe");
  assert.equal(input.merchantName, "  Café  ");
  for (const input of [null, [], {}, { ...recipient, txid: "custom" }, { ...recipient, extra: undefined }]) invalid(() => serializePixBrCode(input), "recipient");
  invalid(() => serializePixBrCode({ ...recipient, key: "invalid" }), "key");
  invalid(() => serializePixBrCode({ ...recipient, merchantCity: "A".repeat(16) }), "merchantCity");
});

test("Pix: entrada monetaria decimal para centavos inteiros", () => {
  for (const [text, cents] of [["", null], ["  ", null], ["0,01", 1], ["1", 100], ["1,2", 120], ["1.23", 123], [" 99999,99 ", pixMaxAmountCents]]) assert.equal(parsePixAmount(text), cents);
  for (const text of [null, 1, "0", "0,00", "-1", "+1", "1e2", "NaN", "Infinity", "1,001", "1.000", "1.234,56", "01", ",01", "1,", "1 00", "100000", "R$ 1", "１", "1\n"]) invalid(() => parsePixAmount(text), "amount");
});

test("Pix: contrato de centavos recusa coercao, fracao e overflow", () => {
  assert.equal(validatePixAmountCents(null), null);
  for (const cents of [1, 100, pixMaxAmountCents]) assert.equal(validatePixAmountCents(cents), cents);
  for (const cents of [undefined, "100", 1n, {}, [], NaN, Infinity, -Infinity, -0, 0, -1, 1.1, pixMaxAmountCents + 1, Number.MAX_SAFE_INTEGER]) {
    invalid(() => validatePixAmountCents(cents), "amount");
    if (cents !== undefined) invalid(() => serializePixBrCode(recipient, cents), "amount");
  }
});

test("Pix: TLVs deterministas, valor opcional e delimitacao de todos os tipos", () => {
  for (const [keyType, key] of [["EVP", recipient.key], ["CPF", "52998224725"], ["CNPJ", "12ABC34501DE35"], ["EMAIL", "a".repeat(65) + "@example.com"]]) {
    for (const cents of [null, 1, 100, 12345, pixMaxAmountCents]) {
      const input = { ...recipient, keyType, key };
      const payload = serializePixBrCode(input, cents);
      assert.equal(serializePixBrCode(input, cents), payload);
      const decoded = fields(payload);
      assert.deepEqual([...decoded.keys()], cents === null ? ["00", "26", "52", "53", "58", "59", "60", "62", "63"] : ["00", "26", "52", "53", "54", "58", "59", "60", "62", "63"]);
      assert.equal(fields(decoded.get("26")).get("01"), key);
      assert.equal(fields(decoded.get("26")).get("00"), "br.gov.bcb.pix");
      assert.equal(fields(decoded.get("62")).get("05"), "***");
      assert.equal(decoded.get("54"), new Map([[null, undefined], [1, "0.01"], [100, "1.00"], [12345, "123.45"], [pixMaxAmountCents, "99999.99"]]).get(cents));
      assert.equal(decoded.get("63"), crc16CcittFalse(new TextEncoder().encode(payload.slice(0, -4))));
    }
  }
});

test("Pix: erros sanitizados nao incluem dados de entrada", () => {
  const sensitive = "segredo-invalido@example.com\n";
  try { normalizePixKey("EMAIL", sensitive); assert.fail("expected rejection"); }
  catch (error) { assert.ok(error instanceof PixValidationError); assert.equal(error.message.includes(sensitive), false); assert.equal(error.message, "Invalid Pix field: key"); }
});
