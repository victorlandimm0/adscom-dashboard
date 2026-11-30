// Formatação pt-BR usada pela Central de Inteligência Local (servidor e cliente).

const integer = new Intl.NumberFormat("pt-BR");
const oneDecimal = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const months = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const monthsLong = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

const twoDecimals = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Duas casas: só para projeções de meta, onde o arredondamento de uma casa esconderia a diferença.
export const formatRatingPrecise = (value: number) => twoDecimals.format(Math.floor(value * 100 + 1e-9) / 100);
// Média calculada com duas casas, arredondada (4,526 → 4,53). Para metas use formatRatingPrecise, que nunca arredonda para cima.
export const formatAverage = (value: number | null) => (value === null ? "—" : twoDecimals.format(Math.round(value * 100) / 100));
export const round1 = (value: number) => Math.round(value * 10) / 10;
export const formatInt = (value: number) => integer.format(Math.round(value));
// Nota como o Google exibe: uma casa decimal.
export const formatRating = (value: number | null) => (value === null ? "—" : oneDecimal.format(round1(value)));
export const formatPercent = (ratio: number | null) => (ratio === null ? "—" : `${integer.format(Math.round(ratio * 100))}%`);
export function formatSignedPercent(ratio: number | null) {
  if (ratio === null) return null;
  const value = Math.round(ratio * 100);
  return value === 0 ? "0%" : `${value > 0 ? "+" : "−"}${integer.format(Math.abs(value))}%`;
}
export function formatSignedInt(value: number) {
  return value === 0 ? "0" : `${value > 0 ? "+" : "−"}${integer.format(Math.abs(value))}`;
}
export function formatSignedRating(value: number) {
  const rounded = round1(value);
  return rounded === 0 ? "0,0" : `${rounded > 0 ? "+" : "−"}${oneDecimal.format(Math.abs(rounded))}`;
}
export function formatKm(value: number) {
  return value < 1 ? `${integer.format(Math.round(value * 1000))} m` : `${oneDecimal.format(value)} km`;
}
const parts = (iso: string) => iso.split("-").map(Number);
export function formatDay(iso: string) {
  const [, month, day] = parts(iso);
  return `${day} ${months[month - 1]}`;
}
export function formatDate(iso: string) {
  const [year, month, day] = parts(iso);
  return `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`;
}
export function formatMonth(isoMonth: string, long = false) {
  const [, month] = parts(isoMonth);
  return (long ? monthsLong : months)[month - 1];
}
export const plural = (count: number, one: string, many: string) => `${formatInt(count)} ${count === 1 ? one : many}`;

// Data relativa à data de referência ("há 3 dias"); a data exata vai no atributo title.
export function formatRelative(iso: string, referenceIso: string) {
  const days = Math.round((Date.parse(`${referenceIso}T00:00:00Z`) - Date.parse(`${iso}T00:00:00Z`)) / 86_400_000);
  if (days <= 0) return "hoje";
  if (days === 1) return "ontem";
  if (days < 7) return `há ${days} dias`;
  if (days < 30) return `há ${Math.floor(days / 7) === 1 ? "1 semana" : `${Math.floor(days / 7)} semanas`}`;
  if (days < 365) return `há ${Math.floor(days / 30) === 1 ? "1 mês" : `${Math.floor(days / 30)} meses`}`;
  return `há ${Math.floor(days / 365) === 1 ? "1 ano" : `${Math.floor(days / 365)} anos`}`;
}
