import { isMenuText, menuTextLength, prepareMenuText } from "./menu-text.ts";

// Regras de apresentação do editor do Menu Digital (V12, incremento 3.1). Puras e testadas; não validam nem
// gravam nada: o servidor (parseEditorPayload + banco) continua sendo a autoridade.

export type EditorBadge = { key: "live" | "pending" | "never" | "dirty"; label: string };
export function editorBadges({ published, publishedDraftRevision, draftRevision, dirty }: {
  published: boolean; publishedDraftRevision: number | null; draftRevision: number; dirty: boolean;
}): EditorBadge[] {
  const badges: EditorBadge[] = published
    ? [{ key: "live", label: "Publicado" }, ...(publishedDraftRevision !== draftRevision ? [{ key: "pending" as const, label: "Alterações pendentes" }] : [])]
    : [{ key: "never", label: "Nunca publicado" }];
  return dirty ? [...badges, { key: "dirty", label: "Alterações não salvas" }] : badges;
}

type FieldKind = "displayName" | "description" | "theme" | "type" | "title" | "destinationUrl";
const identityIds: Record<string, string> = { displayName: "menu-name", description: "menu-description", theme: "menu-theme" };
const buttonSuffix: Record<string, string> = { type: "type", title: "title", destinationUrl: "url" };
export function fieldId(kind: FieldKind, rowKey?: number): string {
  return identityIds[kind] ?? `button-${rowKey}-${buttonSuffix[kind]}`;
}

// Primeiro campo inválido na ordem visual: identidade (nome, descrição, tema) e depois botões por posição
// (tipo, título, endereço). Erro sem campo (lista/revisão inválida) ou linha inexistente => resumo de erros.
export const errorSummaryId = "editor-errors";
const order = ["displayName", "description", "theme", "type", "title", "destinationUrl"];
export function firstErrorTarget(errors: { field: string; index?: number }[], rowKeys: number[]): { id: string; row: number | null } | null {
  if (errors.length === 0) return null;
  const identity = order.slice(0, 3).find(field => errors.some(error => error.field === field));
  if (identity) return { id: fieldId(identity as FieldKind), row: null };
  const rows = errors.filter(error => order.slice(3).includes(error.field) && Number.isInteger(error.index));
  if (rows.length === 0) return { id: errorSummaryId, row: null };
  const first = rows.sort((a, b) => (a.index as number) - (b.index as number) || order.indexOf(a.field) - order.indexOf(b.field))[0];
  const row = first.index as number;
  return row < rowKeys.length ? { id: fieldId(first.field as FieldKind, rowKeys[row]), row } : { id: errorSummaryId, row: null };
}

// Contador com a MESMA regra do servidor: NFC + remoção das pontas (prepareMenuText) e pontos de código
// (menuTextLength). "valid" repete isMenuText (limite e caracteres proibidos); vazio vale como ausente.
export function fieldCounter(value: string, limit: number): { count: number; limit: number; over: boolean; valid: boolean } {
  const prepared = prepareMenuText(value);
  const count = prepared === null ? 0 : menuTextLength(prepared);
  return { count, limit, over: count > limit, valid: prepared === null || isMenuText(prepared, limit) };
}

// D4: clique que sai do editor por navegação interna comum (o beforeunload cobre recarregar, fechar e externos).
export function isInternalNavigation({ href, origin, currentPath, target, download, button, modifier, guard }: {
  href: string | null; origin: string; currentPath: string; target: string | null; download: boolean;
  button: number; modifier: boolean; guard: string | null;
}): boolean {
  if (!href || button !== 0 || modifier || download || guard === "skip" || (target && target !== "_self")) return false;
  let url: URL;
  try { url = new URL(href, origin + currentPath); } catch { return false; }
  if (url.origin !== origin || (url.protocol !== "http:" && url.protocol !== "https:")) return false;
  return !(url.pathname === currentPath && url.hash !== "");
}
