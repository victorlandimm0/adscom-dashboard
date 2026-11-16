// Contato comercial por WhatsApp da página pública (V7).
// O número vem de ADSCOM_WHATSAPP_NUMBER (somente servidor; não é segredo, mas fica fora do código).
// Só aceita celular brasileiro completo: 55 + DDD (dois dígitos de 1 a 9) + 9 + 8 dígitos.
// Sem número válido, a página mostra "Canal de contato a definir" e nenhum link é criado.

const BRAZIL_MOBILE = /^55[1-9]{2}9\d{8}$/;

export const whatsappGreeting = "Olá! Quero saber mais sobre o ADSCOM NFC.";

export function normalizeWhatsappNumber(raw: string | undefined | null): string | null {
  if (typeof raw !== "string") return null;
  const digits = raw.replace(/[\s().+-]/g, "");
  return BRAZIL_MOBILE.test(digits) ? digits : null;
}

export function whatsappHref(raw: string | undefined | null): string | null {
  const number = normalizeWhatsappNumber(raw);
  return number ? `https://wa.me/${number}?text=${encodeURIComponent(whatsappGreeting)}` : null;
}
