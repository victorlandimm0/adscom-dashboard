import { isHttpsDestination, type ConfigurationResult } from "./plate-configuration.ts";

// Fluxo de interface editar -> pre-visualizar -> confirmar. Sem regra de negocio propria:
// validacao de destino vem de plate-configuration.ts e a autorizacao final e do banco.

// Espelho do contrato aprovado (Opcao A + Q3.2) apenas para exibir ou ocultar o formulario:
// ADMIN_ADSCOM em qualquer estado; CLIENTE somente com a placa ACTIVE.
export function canConfigurePlate({ isAdmin, status }: { isAdmin: boolean; status: string }): boolean {
  return isAdmin || status === "ACTIVE";
}

export type ConfigurationStatus =
  | "published" | "replayed" | "revision-conflict" | "idempotency-conflict" | "forbidden"
  | "not-allowed" | "invalid-destination" | "confirmation-required" | "unavailable" | "failed" | "destination-blocked";

export function configurationStatusFor(result: Exclude<ConfigurationResult, { status: "UNKNOWN" }>): ConfigurationStatus {
  if (result.status === "CONFIRMED") return result.outcome === "COMMITTED" ? "published" : "replayed";
  switch (result.reason) {
    case "REVISION_CONFLICT": return "revision-conflict";
    case "IDEMPOTENCY_CONFLICT": return "idempotency-conflict";
    case "FORBIDDEN": return "forbidden";
    case "INVALID_REQUEST": return "invalid-destination";
    case "DESTINATION_BLOCKED": return "destination-blocked";
    default: return "failed";
  }
}

export const configurationMessages: Record<ConfigurationStatus, { text: string; success: boolean }> = {
  published: { text: "Destino publicado.", success: true },
  replayed: { text: "Esta publicação já havia sido concluída. Nada foi duplicado.", success: true },
  "revision-conflict": { text: "A configuração desta placa mudou desde a sua revisão. Confira o destino publicado e revise novamente.", success: false },
  "idempotency-conflict": { text: "Esta confirmação já foi usada para outro destino. Revise o destino novamente antes de publicar.", success: false },
  forbidden: { text: "Você não tem permissão para publicar nesta placa.", success: false },
  "not-allowed": { text: "A configuração desta placa fica disponível após a ativação pela equipe ADSCOM.", success: false },
  "invalid-destination": { text: "Informe um endereço HTTPS completo e válido, com o domínio em letras minúsculas e a barra após o domínio (por exemplo, https://www.exemplo.com.br/), sem espaços, porta, credenciais ou #.", success: false },
  "confirmation-required": { text: "Confirme a publicação para continuar.", success: false },
  unavailable: { text: "Placa indisponível nesta empresa. Atualize a página.", success: false },
  // Mensagem aprovada para o CLIENTE: nunca revela motivo, autoria ou detalhes do bloqueio.
  "destination-blocked": { text: "Destino indisponível por segurança.", success: false },
  failed: { text: "Não foi possível publicar. Nenhuma alteração foi confirmada; tente novamente.", success: false },
};

export function isConfigurationStatus(value: unknown): value is ConfigurationStatus {
  return typeof value === "string" && Object.hasOwn(configurationMessages, value);
}

export type ConfigurationReview = { destinationUrl: string; baseRevision: number; idempotencyKey: string; unknown: boolean };
const keyPattern = /^cfg-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const revisionPattern = /^(0|[1-9][0-9]{0,15})$/;

// A revisao viaja na URL da propria pagina (destino publico, sem segredo). Tudo e
// revalidado aqui e novamente no banco: a URL nunca concede autorizacao.
export function reviewSearch(review: Omit<ConfigurationReview, "unknown">, unknown = false): string {
  const params = new URLSearchParams({ step: "review", destination: review.destinationUrl,
    base: String(review.baseRevision), key: review.idempotencyKey });
  if (unknown) params.set("result", "unknown");
  return `?${params.toString()}`;
}

export function parseReview(search: Record<string, string | string[] | undefined>): ConfigurationReview | null {
  const one = (name: string) => (typeof search[name] === "string" ? search[name] as string : undefined);
  const destination = one("destination"), base = one("base"), key = one("key");
  if (one("step") !== "review" || !isHttpsDestination(destination) || !base || !revisionPattern.test(base) || !key || !keyPattern.test(key)) return null;
  const baseRevision = Number(base);
  if (!Number.isSafeInteger(baseRevision)) return null;
  return { destinationUrl: destination, baseRevision, idempotencyKey: key, unknown: one("result") === "unknown" };
}

export function readBaseRevision(value: FormDataEntryValue | null): number | null {
  if (typeof value !== "string" || !revisionPattern.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}
