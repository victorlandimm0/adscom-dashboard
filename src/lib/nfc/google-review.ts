import { isHttpsDestination } from "./plate-configuration.ts";

// 08F.1: botao "Avaliar no Google". Rotulo padronizado pela ADSCOM (o cliente nao escolhe o titulo) e link aceito
// SOMENTE nos dois formatos oficiais aprovados pelo usuario em 22/11/2026 (mesma regra de
// nfc_private.is_google_review_url no banco, que continua sendo a autoridade):
//   https://g.page/r/{codigo}/review                                  (link curto do Perfil da Empresa)
//   https://search.google.com/local/writereview?placeid={Place ID}     (formato documentado pelo Google)
// Busca generica, perfil, Maps, encurtadores, http e parametros extras sao recusados (falha fechada).
export const googleReviewLabel = "Avaliar no Google";

const patterns = [
  /^https:\/\/g\.page\/r\/[A-Za-z0-9_-]{10,64}\/review$/,
  /^https:\/\/search\.google\.com\/local\/writereview\?placeid=[A-Za-z0-9_-]{10,255}$/,
];

export function isGoogleReviewUrl(value: unknown): value is string {
  return typeof value === "string" && patterns.some(pattern => pattern.test(value)) && isHttpsDestination(value);
}
