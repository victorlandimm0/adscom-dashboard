import { isMenuText, menuTextLimits, prepareMenuText } from "./menu-text.ts";
import { editableMenuButtonTypes, isMenuDraftContent, maxMenuButtons, type EditableMenuButtonType, type MenuDraftContent, type MenuTheme } from "./menus.ts";
import { isHttpsDestination, type RpcClient } from "./plate-configuration.ts";
import type { PublicMenu } from "./public-resolver.ts";

// Editor do Menu Digital (08D.1). Uso exclusivo do servidor com o cliente da sessao: as leituras passam pelas RPCs
// nfc_menu_draft_status (rascunho + revisoes numa unica visao) e nfc_menu_scope (alcance + placas numa unica visao).
// Bloqueios chegam somente como booleanos; o banco continua sendo a autoridade de toda regra.

export type DraftButtonStatus = {
  position: number; type: EditableMenuButtonType; title: string | null; destinationUrl: string | null; visible: boolean; destinationBlocked: boolean;
};
export type DraftStatus = {
  menu: { id: string; organizationId: string; draftRevision: number; publicationRevision: number; scopeRevision: number; currentPublicationId: string | null };
  draft: { displayName: string | null; description: string | null; theme: MenuTheme; buttons: DraftButtonStatus[] };
};
export type ScopePlate = {
  plateId: string; publicCode: string; status: "PREPARED" | "ACTIVE" | "INACTIVE"; locationId: string | null; plateBlocked: boolean; activeAndUnblocked: boolean;
};
export type MenuScope = { menuId: string; scopeRevision: number; plates: ScopePlate[] };
export type ReadResult<T> = { status: "OK"; value: T } | { status: "FORBIDDEN" } | { status: "ERROR" };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isRevision = (value: unknown, min: number) => Number.isSafeInteger(value) && (value as number) >= min;
const record = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null);
const keys = (value: Record<string, unknown>, expected: string[]) => {
  const own = Object.keys(value).sort();
  return own.length === expected.length && [...expected].sort().every((key, index) => key === own[index]);
};

export function parseDraftStatus(value: unknown): DraftStatus | null {
  const root = record(value), menu = record(root?.menu), draft = record(root?.draft);
  if (!root || !menu || !draft || !keys(root, ["menu", "draft"])
    || !keys(menu, ["id", "organizationId", "draftRevision", "publicationRevision", "scopeRevision", "currentPublicationId"])
    || !keys(draft, ["displayName", "description", "theme", "buttons"])) return null;
  if (typeof menu.id !== "string" || !uuidPattern.test(menu.id) || typeof menu.organizationId !== "string" || !uuidPattern.test(menu.organizationId)
    || !isRevision(menu.draftRevision, 1) || !isRevision(menu.publicationRevision, 0) || !isRevision(menu.scopeRevision, 0)
    || !(menu.currentPublicationId === null || (typeof menu.currentPublicationId === "string" && uuidPattern.test(menu.currentPublicationId)))) return null;
  if (!(draft.displayName === null || typeof draft.displayName === "string") || !(draft.description === null || typeof draft.description === "string")
    || (draft.theme !== "LIGHT" && draft.theme !== "DARK") || !Array.isArray(draft.buttons) || draft.buttons.length > maxMenuButtons) return null;
  const buttons: DraftButtonStatus[] = [];
  for (const raw of draft.buttons) {
    const b = record(raw);
    if (!b || !keys(b, ["position", "type", "title", "destinationUrl", "visible", "destinationBlocked"])) return null;
    if (!Number.isInteger(b.position) || (b.position as number) < 1 || (b.position as number) > maxMenuButtons
      || !(editableMenuButtonTypes as readonly unknown[]).includes(b.type) || !(b.title === null || typeof b.title === "string")
      || !(b.destinationUrl === null || typeof b.destinationUrl === "string") || typeof b.visible !== "boolean" || typeof b.destinationBlocked !== "boolean") return null;
    buttons.push(b as unknown as DraftButtonStatus);
  }
  return { menu: menu as unknown as DraftStatus["menu"], draft: { displayName: draft.displayName as string | null,
    description: draft.description as string | null, theme: draft.theme, buttons } };
}

export function parseMenuScope(value: unknown): MenuScope | null {
  const root = record(value);
  if (!root || !keys(root, ["menuId", "scopeRevision", "plates"]) || typeof root.menuId !== "string" || !isRevision(root.scopeRevision, 0)
    || !Array.isArray(root.plates)) return null;
  const plates: ScopePlate[] = [];
  for (const raw of root.plates) {
    const p = record(raw);
    if (!p || !keys(p, ["plateId", "publicCode", "status", "locationId", "plateBlocked", "activeAndUnblocked"])) return null;
    if (typeof p.plateId !== "string" || typeof p.publicCode !== "string" || !["PREPARED", "ACTIVE", "INACTIVE"].includes(p.status as string)
      || !(p.locationId === null || typeof p.locationId === "string") || typeof p.plateBlocked !== "boolean" || typeof p.activeAndUnblocked !== "boolean") return null;
    plates.push(p as unknown as ScopePlate);
  }
  return { menuId: root.menuId, scopeRevision: root.scopeRevision as number, plates };
}

async function read<T>(client: RpcClient, fn: string, menuId: string, parse: (value: unknown) => T | null): Promise<ReadResult<T>> {
  if (!uuidPattern.test(menuId)) return { status: "FORBIDDEN" };
  try {
    const { data, error } = await client.rpc(fn, { menu_id: menuId });
    if (error) return error.code === "42501" || error.code === "22023" ? { status: "FORBIDDEN" } : { status: "ERROR" };
    const value = parse(data);
    return value ? { status: "OK", value } : { status: "ERROR" };
  } catch {
    return { status: "ERROR" };
  }
}

export const readDraftStatus = (client: RpcClient, menuId: string) => read(client, "nfc_menu_draft_status", menuId, parseDraftStatus);
export const readMenuScope = (client: RpcClient, menuId: string) => read(client, "nfc_menu_scope", menuId, parseMenuScope);

// ===== Regras (mesmas da publicacao no banco e do resolver) =====
export type ButtonVisibility = "PUBLIC" | "HIDDEN" | "INCOMPLETE" | "INVALID" | "BLOCKED";
export function buttonVisibility(button: DraftButtonStatus): ButtonVisibility {
  if (!button.visible) return "HIDDEN";
  if (button.title === null || button.destinationUrl === null) return "INCOMPLETE";
  if (!isMenuText(button.title, menuTextLimits.buttonTitle) || !isHttpsDestination(button.destinationUrl)) return "INVALID";
  if (button.destinationBlocked) return "BLOCKED";
  return "PUBLIC";
}

export type PublishImpediment =
  | { code: "NAME_MISSING" } | { code: "NO_BUTTONS" } | { code: "NO_VISIBLE_BUTTON" }
  | { code: "INCOMPLETE_BUTTONS"; positions: number[] } | { code: "INVALID_BUTTONS"; positions: number[] }
  | { code: "BLOCKED_VISIBLE_BUTTONS"; positions: number[] };

// Espelha nfc_private.publish_menu: nome valido; 1-10 botoes; >= 1 visivel; TODOS os configurados completos e validos;
// nenhum VISIVEL bloqueado (oculto bloqueado pode ser publicado oculto). Hosts publicos so o banco conhece (PT422).
export function publishImpediments(draft: DraftStatus["draft"]): PublishImpediment[] {
  const issues: PublishImpediment[] = [];
  if (draft.displayName === null || !isMenuText(draft.displayName, menuTextLimits.displayName)) issues.push({ code: "NAME_MISSING" });
  if (draft.buttons.length === 0) issues.push({ code: "NO_BUTTONS" });
  else if (!draft.buttons.some(b => b.visible)) issues.push({ code: "NO_VISIBLE_BUTTON" });
  const incomplete = draft.buttons.filter(b => b.title === null || b.destinationUrl === null).map(b => b.position);
  const invalid = draft.buttons.filter(b => b.title !== null && b.destinationUrl !== null
    && (!isMenuText(b.title, menuTextLimits.buttonTitle) || !isHttpsDestination(b.destinationUrl))).map(b => b.position);
  const blocked = draft.buttons.filter(b => b.visible && b.destinationBlocked).map(b => b.position);
  if (incomplete.length) issues.push({ code: "INCOMPLETE_BUTTONS", positions: incomplete });
  if (invalid.length) issues.push({ code: "INVALID_BUTTONS", positions: invalid });
  if (blocked.length) issues.push({ code: "BLOCKED_VISIBLE_BUTTONS", positions: blocked });
  return issues;
}

// Representacao FIEL do visitante (mesmos filtros do resolver): somente botoes visiveis, completos, validos e
// desbloqueados; sem nome ou sem botao utilizavel => null (o visitante veria a pagina neutra).
export function previewMenu(draft: DraftStatus["draft"]): PublicMenu | null {
  if (draft.displayName === null || !isMenuText(draft.displayName, menuTextLimits.displayName)) return null;
  if (!(draft.description === null || isMenuText(draft.description, menuTextLimits.description))) return null;
  const buttons = draft.buttons.filter(b => buttonVisibility(b) === "PUBLIC")
    .map(b => ({ type: b.type, title: b.title as string, url: b.destinationUrl as string }));
  return buttons.length ? { name: draft.displayName, description: draft.description, theme: draft.theme, buttons } : null;
}

// ===== Formulario do editor =====
export type EditorButtonInput = { type: string; title: string; destinationUrl: string; visible: boolean };
export type EditorInput = { displayName: string; description: string; theme: string; buttons: EditorButtonInput[] };
export type FieldError = { field: "displayName" | "description" | "theme" | "buttons" | "title" | "destinationUrl" | "type"; index?: number };
export const maxEditorPayload = 32_768;

// Conteudo enviado pelo editor (JSON em campo oculto). Normaliza (NFC, pontas) e valida FORMATO; vazio = ausente
// (rascunho incompleto e permitido). A ordem do array define as posicoes 1..n (subir/descer).
export function parseEditorPayload(raw: unknown): { content: MenuDraftContent } | { errors: FieldError[] } {
  if (typeof raw !== "string" || raw.length > maxEditorPayload) return { errors: [{ field: "buttons" }] };
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return { errors: [{ field: "buttons" }] }; }
  const input = record(value);
  if (!input || !Array.isArray(input.buttons) || input.buttons.length > maxMenuButtons) return { errors: [{ field: "buttons" }] };
  const errors: FieldError[] = [];
  const displayName = prepareMenuText(input.displayName);
  const description = prepareMenuText(input.description);
  if (displayName !== null && !isMenuText(displayName, menuTextLimits.displayName)) errors.push({ field: "displayName" });
  if (description !== null && !isMenuText(description, menuTextLimits.description)) errors.push({ field: "description" });
  if (input.theme !== "LIGHT" && input.theme !== "DARK") errors.push({ field: "theme" });
  const buttons = input.buttons.map((rawButton, index) => {
    const b = record(rawButton) ?? {};
    const title = prepareMenuText(b.title);
    const url = typeof b.destinationUrl === "string" && b.destinationUrl.trim() !== "" ? b.destinationUrl.trim() : null;
    if (!(editableMenuButtonTypes as readonly unknown[]).includes(b.type)) errors.push({ field: "type", index });
    if (title !== null && !isMenuText(title, menuTextLimits.buttonTitle)) errors.push({ field: "title", index });
    if (url !== null && !isHttpsDestination(url)) errors.push({ field: "destinationUrl", index });
    return { position: index + 1, type: b.type as EditableMenuButtonType, title, destinationUrl: url, visible: b.visible === true };
  });
  if (errors.length) return { errors };
  const content: MenuDraftContent = { displayName, description, theme: input.theme as MenuTheme, buttons };
  return isMenuDraftContent(content) ? { content } : { errors: [{ field: "buttons" }] };
}

export const buttonTypeLabels: Record<EditableMenuButtonType, string> = { WEBSITE: "Site / Link", SCHEDULING: "Agendamento", FOOD_MENU: "Cardápio" };
export const visibilityLabels: Record<Exclude<ButtonVisibility, "PUBLIC">, string> = {
  HIDDEN: "oculto", INCOMPLETE: "incompleto (falta título ou endereço)", INVALID: "título ou endereço inválido", BLOCKED: "destino bloqueado pela ADSCOM",
};
export function impedimentText(issue: PublishImpediment): string {
  const at = (positions: number[]) => positions.map(p => `nº ${p}`).join(", ");
  switch (issue.code) {
    case "NAME_MISSING": return "Informe o nome do estabelecimento.";
    case "NO_BUTTONS": return "Adicione ao menos um botão.";
    case "NO_VISIBLE_BUTTON": return "Deixe ao menos um botão visível.";
    case "INCOMPLETE_BUTTONS": return `Complete título e endereço dos botões ${at(issue.positions)} (inclusive ocultos) ou remova-os.`;
    case "INVALID_BUTTONS": return `Corrija título ou endereço dos botões ${at(issue.positions)}.`;
    case "BLOCKED_VISIBLE_BUTTONS": return `Os botões ${at(issue.positions)} apontam para destinos bloqueados pela ADSCOM: oculte-os ou troque o endereço.`;
  }
}

// ===== Estado da tela do editor (serializavel para o componente de cliente) =====
export type EditorNotice = { position: number; title: string | null; reason: string };
export type EditorView = { draftRevision: number; notices: EditorNotice[]; impediments: string[]; publishable: boolean; visitorSeesMenu: boolean };
export type SaveStatus = "IDLE" | "SAVED" | "CONFLICT" | "INVALID" | "FORBIDDEN" | "UNKNOWN" | "ERROR";
// submitted: o que o usuario enviou (preservado em conflito/erro, inclusive sem JavaScript); saved: rascunho gravado
// (normalizado) apos SAVED; view: situacao do rascunho SALVO.
export type SaveState = { status: SaveStatus; draftRevision: number; submitted: EditorInput | null; saved: EditorInput | null; errors: FieldError[]; view: EditorView };

export function buildEditorView(status: DraftStatus): EditorView {
  const notices = status.draft.buttons.flatMap(button => {
    const visibility = buttonVisibility(button);
    return visibility === "PUBLIC" ? [] : [{ position: button.position, title: button.title, reason: visibilityLabels[visibility] }];
  });
  const impediments = publishImpediments(status.draft).map(impedimentText);
  return { draftRevision: status.menu.draftRevision, notices, impediments, publishable: impediments.length === 0,
    visitorSeesMenu: previewMenu(status.draft) !== null };
}

export function editorInputFromDraft(draft: DraftStatus["draft"]): EditorInput {
  return { displayName: draft.displayName ?? "", description: draft.description ?? "", theme: draft.theme,
    buttons: draft.buttons.map(b => ({ type: b.type, title: b.title ?? "", destinationUrl: b.destinationUrl ?? "", visible: b.visible })) };
}

// Entrada bruta do formulario para devolver ao usuario em conflito/erro (somente exibicao; nunca salva daqui).
export function submittedInput(raw: unknown): EditorInput | null {
  if (typeof raw !== "string" || raw.length > maxEditorPayload) return null;
  try {
    const value = record(JSON.parse(raw));
    if (!value || !Array.isArray(value.buttons)) return null;
    const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
    return { displayName: text(value.displayName, 400), description: text(value.description, 800), theme: value.theme === "DARK" ? "DARK" : "LIGHT",
      buttons: value.buttons.slice(0, maxMenuButtons).map(rawButton => {
        const b = record(rawButton) ?? {};
        return { type: (editableMenuButtonTypes as readonly unknown[]).includes(b.type) ? b.type as string : "WEBSITE",
          title: text(b.title, 200), destinationUrl: text(b.destinationUrl, 2048), visible: b.visible === true };
      }) };
  } catch {
    return null;
  }
}
