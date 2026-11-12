// Texto do Menu Digital (nome, descricao, titulo de botao). MESMA regra de nfc_private.is_menu_text
// (o banco e a autoridade; a equivalencia e testada contra o PostgreSQL local):
// - Unicode NFC obrigatorio (o servidor normaliza antes de enviar; o banco recusa outra forma);
// - limite em PONTOS DE CODIGO (char_length no PostgreSQL UTF-8; Array.from aqui, nunca .length,
//   que conta unidades UTF-16). Emojis compostos (ZWJ, tons de pele, bandeiras) contam varios pontos;
// - linha unica: recusa controles C0/C1 (inclui quebras de linha), U+2028/U+2029, controles e marcas
//   bidirecionais e invisiveis que permitem disfarce; recusa espaco nas pontas.
export const menuTextLimits = { displayName: 80, description: 160, buttonTitle: 40 } as const;

function isForbiddenCodePoint(cp: number): boolean {
  return cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f)
    || cp === 0x061c || cp === 0x200b || cp === 0x200e || cp === 0x200f || cp === 0x2028 || cp === 0x2029
    || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2060 && cp <= 0x2064) || (cp >= 0x2066 && cp <= 0x2069)
    || cp === 0xfeff
    // Surrogates isolados: o PostgreSQL (UTF-8) nao os armazena.
    || (cp >= 0xd800 && cp <= 0xdfff);
}

function isEdgeSpace(cp: number): boolean {
  return cp === 0x20 || cp === 0xa0 || cp === 0x1680 || (cp >= 0x2000 && cp <= 0x200a)
    || cp === 0x202f || cp === 0x205f || cp === 0x3000;
}

export function menuTextLength(value: string): number {
  return Array.from(value).length;
}

export function isMenuText(value: unknown, maxLength: number): value is string {
  if (typeof value !== "string" || !Number.isSafeInteger(maxLength) || value.normalize("NFC") !== value) return false;
  const points = Array.from(value, point => point.codePointAt(0) as number);
  if (points.length < 1 || points.length > maxLength) return false;
  if (points.some(isForbiddenCodePoint)) return false;
  return !isEdgeSpace(points[0]) && !isEdgeSpace(points[points.length - 1]);
}

// Entrada de formulario: NFC e remocao de espacos/quebras nas pontas. Vazio vira ausente (null).
// Nao corrige o conteudo interno: controles ou excesso continuam recusados pela validacao.
export function prepareMenuText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const points = Array.from(value.normalize("NFC"));
  const trimmable = (point: string) => {
    const cp = point.codePointAt(0) as number;
    return isEdgeSpace(cp) || (cp >= 0x09 && cp <= 0x0d);
  };
  let start = 0;
  let end = points.length;
  while (start < end && trimmable(points[start])) start += 1;
  while (end > start && trimmable(points[end - 1])) end -= 1;
  return start < end ? points.slice(start, end).join("") : null;
}
