import { randomUUID } from "node:crypto";
import { classifyConfigurationError, type ConfigurationAbortReason, type RpcClient } from "./plate-configuration.ts";

// Associacao placa -> menu (incremento 08B), modo MENU. Uso exclusivo do servidor com o cliente da sessao.
// N1: ate o 08C somente ADMIN, em placa PREPARED/INACTIVE; a ativacao em MENU continua recusada.
// Desassociar = publicar um destino DIRECT (configurePlateDirect). Uma chamada = uma transacao.
export const configurePlateMenuRpc = "nfc_configure_plate_menu";

export type ConfigurePlateMenuRequest = { plateId: string; baseRevision: number; menuId: string; idempotencyKey: string };
// MENU_UNAVAILABLE (PT422): placa ACTIVE (N1) ou menu ainda nao publicado (N2).
export type PlateMenuAbortReason = ConfigurationAbortReason | "MENU_UNAVAILABLE";
export type PlateMenuResult =
  | { status: "CONFIRMED"; outcome: "COMMITTED" | "IDEMPOTENT_REPLAY"; configurationId: string; revision: number; menuId: string }
  | { status: "ABORTED"; reason: PlateMenuAbortReason }
  | { status: "UNKNOWN"; reason: "COMMIT_UNKNOWN" };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const idempotencyKeyPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export function isConfigurePlateMenuRequest(value: unknown): value is ConfigurePlateMenuRequest {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  return typeof r.plateId === "string" && uuidPattern.test(r.plateId) && typeof r.menuId === "string" && uuidPattern.test(r.menuId)
    && Number.isSafeInteger(r.baseRevision) && (r.baseRevision as number) >= 0 && (r.baseRevision as number) < Number.MAX_SAFE_INTEGER
    && typeof r.idempotencyKey === "string" && idempotencyKeyPattern.test(r.idempotencyKey);
}

export function newPlateMenuIdempotencyKey(): string {
  return `plate-menu-${randomUUID()}`;
}

export function classifyPlateMenuError(error: { code?: string | null } | null): PlateMenuResult {
  if (error?.code === "PT422") return { status: "ABORTED", reason: "MENU_UNAVAILABLE" };
  return classifyConfigurationError(error) as PlateMenuResult;
}

export function classifyPlateMenuData(data: unknown, request: ConfigurePlateMenuRequest): PlateMenuResult {
  const unknown = { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" } as const;
  if (!data || typeof data !== "object") return unknown;
  const d = data as { outcome?: unknown; configurationId?: unknown; plate?: Record<string, unknown>; current?: Record<string, unknown> };
  if ((d.outcome !== "COMMITTED" && d.outcome !== "IDEMPOTENT_REPLAY") || typeof d.configurationId !== "string") return unknown;
  const plate = d.plate, current = d.current;
  if (!plate || !current || plate.id !== request.plateId || plate.currentConfigurationId !== current.id
    || plate.configurationRevision !== current.revision || !Number.isSafeInteger(current.revision)) return unknown;
  // Um replay informa a configuracao ATUAL; se ela ja nao e MENU, o resultado precisa ser reconsultado.
  if (current.mode !== "MENU" || typeof current.menuId !== "string" || current.destinationUrl !== null) return unknown;
  if (d.outcome === "COMMITTED" && (current.id !== d.configurationId || current.revision !== request.baseRevision + 1
    || current.menuId !== request.menuId)) return unknown;
  return { status: "CONFIRMED", outcome: d.outcome, configurationId: d.configurationId, revision: current.revision as number,
    menuId: current.menuId };
}

export async function configurePlateMenu(client: RpcClient, request: ConfigurePlateMenuRequest): Promise<PlateMenuResult> {
  if (!isConfigurePlateMenuRequest(request)) return { status: "ABORTED", reason: "INVALID_REQUEST" }; // nada enviado
  let response: { data: unknown; error: { code?: string | null } | null };
  try {
    response = await client.rpc(configurePlateMenuRpc, { plate_id: request.plateId, base_revision: request.baseRevision,
      menu_id: request.menuId, idempotency_key: request.idempotencyKey });
  } catch {
    return { status: "UNKNOWN", reason: "COMMIT_UNKNOWN" };
  }
  if (response.error) return classifyPlateMenuError(response.error);
  return classifyPlateMenuData(response.data, request);
}
