import { randomBytes } from "node:crypto";

// P7 / decisão 8: 16 bytes aleatórios (128 bits) em Base64URL sem padding, 22 caracteres.
// O último caractere carrega só 2 bits; a forma canônica é a mesma exigida pelo banco.
const publicCodePattern = /^[A-Za-z0-9_-]{21}[AQgw]$/;

export function generatePublicCode(): string {
  return randomBytes(16).toString("base64url");
}

export function isPublicCode(value: unknown): value is string {
  return typeof value === "string" && publicCodePattern.test(value)
    && Buffer.from(value, "base64url").toString("base64url") === value;
}
