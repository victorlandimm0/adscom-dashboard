import { randomUUID } from "node:crypto";
import { isMenuText, menuTextLimits } from "./menu-text.ts";
import { isHttpsDestination, type RpcClient } from "./plate-configuration.ts";

// Menu Digital Inteligente, incremento 08A: criacao, rascunho e publicacao por RPC unica (uma chamada =
// uma transacao). Uso exclusivo do servidor com o cliente Supabase da sessao (JWT do proprio usuario).
// Identidade nunca e enviada; o tenant do rascunho/publicacao vem do menu travado no banco.
export const createMenuRpc = "nfc_create_menu";
export const saveMenuDraftRpc = "nfc_save_menu_draft";
export const publishMenuRpc = "nfc_publish_menu";

// Catalogo fechado V1 (8 tipos). No 08A somente os tres tipos HTTPS de titulo configuravel podem ser
// cadastrados; Google e os demais permanecem previstos na estrutura, com cadastro indisponivel (M3).
export const menuButtonTypes = ["GOOGLE_REVIEW", "WHATSAPP", "INSTAGRAM", "WEBSITE", "LOCATION", "PHONE", "SCHEDULING", "FOOD_MENU"] as const;
export const editableMenuButtonTypes = ["WEBSITE", "SCHEDULING", "FOOD_MENU"] as const;
export type MenuButtonType = (typeof menuButtonTypes)[number];
export type EditableMenuButtonType = (typeof editableMenuButtonTypes)[number];
export type MenuTheme = "LIGHT" | "DARK";
export const maxMenuButtons = 10;

export type MenuDraftButton = {
  position: number;
  type: EditableMenuButtonType;
  title: string | null;
  destinationUrl: string | null;
  visible: boolean;
};
// Rascunho pode estar incompleto (D3): campos ausentes sao null; o formato do que existe e validado.
export type MenuDraftContent = {
  displayName: string | null;
  description: string | null;
  theme: MenuTheme;
  buttons: MenuDraftButton[];
};

export type MenuAbortReason =
  | "INVALID_REQUEST" | "FORBIDDEN" | "REVISION_CONFLICT" | "IDEMPOTENCY_CONFLICT" | "NOT_PUBLISHABLE"
  | "DESTINATION_BLOCKED" | "INCONSISTENT" | "ISOLATION_UNAVAILABLE" | "TRANSACTION_ABORTED";
export type MenuState = {
  id: string; organizationId: string; draftRevision: number; publicationRevision: number; currentPublicationId: string | null;
  // Alcance (08B): informado pela publicacao; criar/salvar nao o alteram.
  scopeRevision?: number;
};
// CONFIRMED: banco confirmou. ABORTED: erro do banco/PostgREST (transacao desfeita). UNKNOWN: rede/timeout ou
// resposta inverificavel; nunca e falha definitiva. Criar/publicar: reenviar o MESMO pedido (mesma chave)
// reconcilia por replay. Salvar rascunho: recarregar o menu; reenvio com a base antiga recebe REVISION_CONFLICT.
export type MenuResult =
  | { status: "CONFIRMED"; outcome: "COMMITTED" | "IDEMPOTENT_REPLAY"; menu: MenuState; publicationId?: string }
  | { status: "ABORTED"; reason: MenuAbortReason }
  | { status: "UNKNOWN"; reason: "COMMIT_UNKNOWN" };

type RpcError = { code?: string | null; message?: string } | null;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const idempotencyKeyPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const isRevision = (value: unknown, min: number): value is number =>
  Number.isSafeInteger(value) && (value as number) >= min && (value as number) < Number.MAX_SAFE_INTEGER;
const hasExactKeys = (value: object, keys: string[]) => {
  const own = Object.keys(value).sort();
  return own.length === keys.length && own.every((key, index) => key === [...keys].sort()[index]);
};

export function isMenuDraftButton(value: unknown): value is MenuDraftButton {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (!hasExactKeys(value, ["position", "type", "title", "destinationUrl", "visible"])) return false;
  const b = value as Record<string, unknown>;
  return Number.isInteger(b.position) && (b.position as number) >= 1 && (b.position as number) <= maxMenuButtons
    && (editableMenuButtonTypes as readonly unknown[]).includes(b.type)
    && typeof b.visible === "boolean"
    && (b.title === null || isMenuText(b.title, menuTextLimits.buttonTitle))
    && (b.destinationUrl === null || isHttpsDestination(b.destinationUrl));
}

export function isMenuDraftContent(value: unknown): value is MenuDraftContent {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (!hasExactKeys(value, ["displayName", "description", "theme", "buttons"])) return false;
  const c = value as Record<string, unknown>;
  if (!(c.displayName === null || isMenuText(c.displayName, menuTextLimits.displayName))) return false;
  if (!(c.description === null || isMenuText(c.description, menuTextLimits.description))) return false;
  if (c.theme !== "LIGHT" && c.theme !== "DARK") return false;
  if (!Array.isArray(c.buttons) || c.buttons.length > maxMenuButtons || !c.buttons.every(isMenuDraftButton)) return false;
  const positions = new Set(c.buttons.map(button => (button as MenuDraftButton).position));
  return positions.size === c.buttons.length;
}

// Pre-verificacao para a interface (o banco revalida integralmente e consulta bloqueios, que aqui nao
// sao conhecidos): nome, pelo menos um botao visivel e TODOS os configurados completos.
export function isPublishableDraft(content: MenuDraftContent): boolean {
  return isMenuDraftContent(content) && content.displayName !== null && content.buttons.length >= 1
    && content.buttons.some(button => button.visible)
    && content.buttons.every(button => button.title !== null && button.destinationUrl !== null);
}

export function newMenuIdempotencyKey(operation: "create" | "publish"): string {
  return `menu-${operation}-${randomUUID()}`;
}

const sqlStateReasons: Record<string, MenuAbortReason> = {
  "42501": "FORBIDDEN",
  PT409: "REVISION_CONFLICT", // base desatualizada; HTTP 409, nunca retentado pelo PostgREST
  "40001": "REVISION_CONFLICT", // so chega aqui se o PostgREST esgotar suas retentativas
  "23505": "IDEMPOTENCY_CONFLICT",
  "22023": "INVALID_REQUEST",
  PT422: "NOT_PUBLISHABLE",
  PT423: "DESTINATION_BLOCKED", // sem motivo, autoria ou identificador do bloqueio
  "23514": "INCONSISTENT",
  "23503": "INCONSISTENT",
  "55000": "ISOLATION_UNAVAILABLE",
};
const postgrestReasons: Record<string, MenuAbortReason> = { PGRST301: "FORBIDDEN", PGRST302: "FORBIDDEN", PGRST303: "FORBIDDEN" };

export function classifyMenuError(error: RpcError): MenuResult {
  const code = typeof error?.code === "string" ? error.code : "";
  if (Object.hasOwn(postgrestReasons, code)) return { status: "ABORTED", reason: postgrestReasons[code] };
  if (/^[0-9A-Z]{5}$/.test(code)) return { status: "ABORTED", reason: sqlStateReasons[code] ?? "TRANSACTION_ABORTED" };
  return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
}

function readMenuState(value: unknown): MenuState | null {
  if (!value || typeof value !== "object") return null;
  const m = value as Record<string, unknown>;
  if (typeof m.id !== "string" || typeof m.organizationId !== "string" || !isRevision(m.draftRevision, 1)
    || !isRevision(m.publicationRevision, 0)) return null;
  const current = m.currentPublicationId;
  if (!((m.publicationRevision === 0 && current === null) || (m.publicationRevision !== 0 && typeof current === "string"))) return null;
  if (m.scopeRevision !== undefined && !isRevision(m.scopeRevision, 0)) return null;
  return { id: m.id, organizationId: m.organizationId, draftRevision: m.draftRevision as number,
    publicationRevision: m.publicationRevision as number, currentPublicationId: current as string | null,
    ...(m.scopeRevision !== undefined ? { scopeRevision: m.scopeRevision as number } : {}) };
}

async function callMenuRpc(client: RpcClient, fn: string, args: Record<string, unknown>,
  check: (data: Record<string, unknown>, menu: MenuState) => boolean): Promise<MenuResult> {
  let response: { data: unknown; error: RpcError };
  try {
    response = await client.rpc(fn, args);
  } catch {
    return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
  }
  if (response.error) return classifyMenuError(response.error);
  const data = response.data as Record<string, unknown> | null;
  const menu = readMenuState(data?.menu);
  if (!data || !menu || (data.outcome !== "COMMITTED" && data.outcome !== "IDEMPOTENT_REPLAY") || !check(data, menu)) {
    return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
  }
  return { status: "CONFIRMED", outcome: data.outcome as "COMMITTED" | "IDEMPOTENT_REPLAY", menu,
    ...(typeof data.publicationId === "string" ? { publicationId: data.publicationId } : {}) };
}

export async function createMenu(client: RpcClient, request: { organizationId: string; idempotencyKey: string }): Promise<MenuResult> {
  if (!uuidPattern.test(String(request?.organizationId)) || !idempotencyKeyPattern.test(String(request?.idempotencyKey))) {
    return { status: "ABORTED", reason: "INVALID_REQUEST" };
  }
  return callMenuRpc(client, createMenuRpc, { organization_id: request.organizationId, idempotency_key: request.idempotencyKey },
    (_, menu) => menu.organizationId === request.organizationId);
}

export async function saveMenuDraft(client: RpcClient,
  request: { menuId: string; baseRevision: number; content: MenuDraftContent }): Promise<MenuResult> {
  if (!uuidPattern.test(String(request?.menuId)) || !isRevision(request?.baseRevision, 1) || !isMenuDraftContent(request.content)) {
    return { status: "ABORTED", reason: "INVALID_REQUEST" }; // nada enviado
  }
  return callMenuRpc(client, saveMenuDraftRpc, { menu_id: request.menuId, base_revision: request.baseRevision, content: request.content },
    (data, menu) => data.outcome === "COMMITTED" && menu.id === request.menuId && menu.draftRevision === request.baseRevision + 1);
}

// Publicar confirma rascunho, publicacao vigente E alcance (08B): baseScopeRevision e a revisao do conjunto de
// placas associadas apresentado ao usuario. Leia scope_revision ANTES da lista de placas: se a lista mudar
// depois, a revisao lida fica desatualizada e a publicacao falha com REVISION_CONFLICT (nunca o contrario).
export async function publishMenu(client: RpcClient, request: { menuId: string; baseDraftRevision: number;
  basePublicationRevision: number; baseScopeRevision: number; idempotencyKey: string }): Promise<MenuResult> {
  if (!uuidPattern.test(String(request?.menuId)) || !isRevision(request?.baseDraftRevision, 1)
    || !isRevision(request?.basePublicationRevision, 0) || !isRevision(request?.baseScopeRevision, 0)
    || !idempotencyKeyPattern.test(String(request?.idempotencyKey))) {
    return { status: "ABORTED", reason: "INVALID_REQUEST" };
  }
  return callMenuRpc(client, publishMenuRpc, { menu_id: request.menuId, base_draft_revision: request.baseDraftRevision,
    base_publication_revision: request.basePublicationRevision, base_scope_revision: request.baseScopeRevision,
    idempotency_key: request.idempotencyKey },
  (data, menu) => {
    const current = data.current as Record<string, unknown> | undefined;
    if (menu.id !== request.menuId || typeof data.publicationId !== "string" || !current || current.id !== menu.currentPublicationId
      || current.revision !== menu.publicationRevision || menu.scopeRevision === undefined) return false;
    // Replay informa a publicacao VIGENTE (nunca reativa uma publicacao antiga).
    return data.outcome !== "COMMITTED" || (data.publicationId === menu.currentPublicationId
      && menu.publicationRevision === request.basePublicationRevision + 1 && current.draftRevision === request.baseDraftRevision
      && current.scopeRevision === request.baseScopeRevision && menu.scopeRevision === request.baseScopeRevision);
  });
}
