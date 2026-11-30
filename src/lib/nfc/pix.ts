// 08F.2.1: contrato puro; nao consulta DICT, banco nem gera imagens.
// Fontes: BCB MPI 2.10.0 §§2.5–2.6; API DICT 2.13.0 (Chave);
// BR Code 2.0.0 (59: 25 caracteres, 60: 15); Receita Federal manual-dv-cnpj.pdf.
// https://www.bcb.gov.br/content/estabilidadefinanceira/pix/API-DICT.html
// https://www.bcb.gov.br/content/estabilidadefinanceira/pix/Regulamento_Pix/II_ManualdePadroesparaIniciacaodoPix.pdf
export type PixKeyType = "CPF" | "CNPJ" | "EMAIL" | "EVP";
export const pixMaxAmountCents = 9_999_999;
export type PixRecipient = Readonly<{
  keyType: PixKeyType;
  key: string;
  merchantName: string;
  merchantCity: string;
}>;

// Erros nunca incluem chave, nome, cidade ou valor recebidos.
export class PixValidationError extends Error {
  readonly field: "keyType" | "key" | "merchantName" | "merchantCity" | "amount" | "recipient";
  constructor(field: PixValidationError["field"]) {
    super(`Invalid Pix field: ${field}`);
    this.name = "PixValidationError";
    this.field = field;
  }
}

function asciiInput(value: unknown, field: PixValidationError["field"], max: number): string {
  if (typeof value !== "string" || value.length > max || /[^\x20-\x7e]/u.test(value)) throw new PixValidationError(field);
  return value.trim();
}

function checkDigit(base: string, weights: readonly number[]): string {
  const remainder = Array.from(base).reduce((sum, char, i) => sum + (char.charCodeAt(0) - 48) * weights[i], 0) % 11;
  return String(remainder < 2 ? 0 : 11 - remainder);
}

export function normalizePixKey(type: unknown, value: unknown): string {
  if (type !== "CPF" && type !== "CNPJ" && type !== "EMAIL" && type !== "EVP") throw new PixValidationError("keyType");
  let key = asciiInput(value, "key", 256);
  if (type === "CPF") {
    if (/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(key)) key = key.replace(/[.-]/g, "");
    if (!/^\d{11}$/.test(key) || /^(\d)\1{10}$/.test(key)
      || checkDigit(key.slice(0, 9), [10, 9, 8, 7, 6, 5, 4, 3, 2]) !== key[9]
      || checkDigit(key.slice(0, 10), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]) !== key[10]) throw new PixValidationError("key");
  } else if (type === "CNPJ") {
    key = key.toUpperCase();
    if (/^[A-Z0-9]{2}\.[A-Z0-9]{3}\.[A-Z0-9]{3}\/[A-Z0-9]{4}-\d{2}$/.test(key)) key = key.replace(/[./-]/g, "");
    if (!/^[A-Z0-9]{12}\d{2}$/.test(key) || /^(\d)\1{13}$/.test(key)
      || checkDigit(key.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) !== key[12]
      || checkDigit(key.slice(0, 13), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) !== key[13]) throw new PixValidationError("key");
  } else if (type === "EMAIL") {
    key = key.toLowerCase();
    // Regex publicada pelo DICT; nao substituir por regex generica de e-mail.
    if (key.length > 77 || !/^[a-z0-9.!#$'*+\/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/.test(key)) throw new PixValidationError("key");
  } else {
    key = key.toLowerCase();
    // Formato EVP do DICT, sem impor UUIDv4 (o vetor oficial MPI usa outro nibble).
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(key)) throw new PixValidationError("key");
  }
  return key;
}

export function normalizePixMerchantText(value: unknown, field: "merchantName" | "merchantCity"): string {
  if (typeof value !== "string" || value.length > 256) throw new PixValidationError(field);
  // Perfil interoperavel ASCII: decompor acentos latinos, preservar caixa/pontuacao;
  // controles, emojis e caracteres nao representaveis sao recusados, nao apagados.
  const text = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const normalized = asciiInput(text, field, 256).replace(/ +/g, " ");
  if (!normalized || normalized.length > (field === "merchantName" ? 25 : 15)) throw new PixValidationError(field);
  return normalized;
}

export function normalizePixRecipient(value: unknown): PixRecipient {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new PixValidationError("recipient");
  const input = value as Record<string, unknown>;
  if (Object.keys(input).sort().join(",") !== "key,keyType,merchantCity,merchantName") throw new PixValidationError("recipient");
  const key = normalizePixKey(input.keyType, input.key);
  return {
    keyType: input.keyType as PixKeyType, key,
    merchantName: normalizePixMerchantText(input.merchantName, "merchantName"),
    merchantCity: normalizePixMerchantText(input.merchantCity, "merchantCity"),
  };
}

export function validatePixAmountCents(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > pixMaxAmountCents) throw new PixValidationError("amount");
  return value;
}

// Entrada decimal sem separador de milhar; virgula OU ponto. Nao converter reais
// via parseFloat/multiplicacao: a representacao interna e sempre centavos inteiros.
export function parsePixAmount(value: unknown): number | null {
  const text = asciiInput(value, "amount", 32);
  if (!text) return null;
  if (!/^(?:0|[1-9]\d{0,4})(?:[.,]\d{1,2})?$/.test(text)) throw new PixValidationError("amount");
  const [whole, fraction = ""] = text.split(/[.,]/);
  return validatePixAmountCents(Number(whole) * 100 + Number(fraction.padEnd(2, "0")));
}

export function crc16CcittFalse(bytes: Uint8Array): string {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc & 0x8000) ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function tlv(id: string, value: string): string {
  // Todos os valores ja sao ASCII: comprimento em bytes = caracteres.
  if (!value.length || value.length > 99) throw new PixValidationError("recipient");
  return id + String(value.length).padStart(2, "0") + value;
}

export function serializePixBrCode(input: unknown, amountCents: unknown = null): string {
  const recipient = normalizePixRecipient(input);
  const cents = validatePixAmountCents(amountCents);
  const amount = cents === null ? "" : tlv("54", `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`);
  const payload = tlv("00", "01") + tlv("26", tlv("00", "br.gov.bcb.pix") + tlv("01", recipient.key))
    + tlv("52", "0000") + tlv("53", "986") + amount + tlv("58", "BR")
    + tlv("59", recipient.merchantName) + tlv("60", recipient.merchantCity) + tlv("62", tlv("05", "***")) + "6304";
  return payload + crc16CcittFalse(new TextEncoder().encode(payload));
}
