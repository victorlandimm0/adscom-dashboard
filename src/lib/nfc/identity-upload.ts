// Upload das imagens de identidade do Menu Digital (capa e foto de perfil), incremento M1.7. SOMENTE SERVIDOR.
// Ordem: pedido -> vaga de concorrencia -> autorizacao previa (JWT do usuario) -> processamento em memoria ->
// teto da mestre -> gravacao pelo GRAVADOR (credencial so do servidor, sem upsert) -> registro com o JWT do USUARIO
// (o banco revalida can_manage e confere md5/bytes declarados contra eTag/tamanho do Storage) -> compensacao.
// O arquivo enviado nunca e gravado nem devolvido; so a mestre processada chega ao Storage.
// Limites adotados e fundamentos: docs/nfc-identidade-schema.md, secao 14.
import { createHash, randomUUID } from "node:crypto";
import { logoImageLimits } from "./identity-image.ts";
import { processIdentityImage, type IdentityProcessingLimits, type ProcessedIdentityImage } from "./identity-processing.ts";

export type IdentityImageKind = "PROFILE" | "COVER";

// Entrada = limites JA APROVADOS do logotipo (5 MiB, 4096 px por lado); nenhum limite de entrada novo.
const input = { maxInputBytes: logoImageLimits.maxBytes, maxInputDimension: logoImageLimits.maxDimension,
  maxInputPixels: logoImageLimits.maxDimension * logoImageLimits.maxDimension } as const;
const output = Object.freeze({ format: "webp", quality: 82 } as const);
export const identityUploadLimits: Readonly<Record<IdentityImageKind, Readonly<IdentityProcessingLimits>>> = Object.freeze({
  PROFILE: Object.freeze({ ...input, masterMaxDimension: 1024, output }),
  COVER: Object.freeze({ ...input, masterMaxDimension: 2560, output }),
});
// Teto da MESTRE processada (igual ao file_size_limit do bucket, migration 20261120000400).
export const identityMasterMaxBytes = 5 * 1024 * 1024;

export type IdentityWriter = {
  upload(path: string, bytes: Uint8Array, description: IdentityObjectDescription): Promise<boolean>;
  remove(path: string): Promise<boolean>;
};
export type IdentityObjectDescription = { sha256: string; md5: string; bytes: number; width: number; height: number };
export type RegisteredIdentityAsset = { id: string; organizationId: string; format: string; width: number; height: number };
export type RegisterOutcome = { ok: true; asset: RegisteredIdentityAsset } | { ok: false; code: string };

export type UploadGate = { tryAcquire(userId: string): (() => void) | null };
export type IdentityUploadDeps = {
  gate: UploadGate;
  canManage(organizationId: string): Promise<"YES" | "NO" | "UNAVAILABLE">;
  writer(): Promise<IdentityWriter | null>;
  register(organizationId: string, assetId: string): Promise<RegisterOutcome>;
  process?: (file: Uint8Array, limits: IdentityProcessingLimits) => Promise<ProcessedIdentityImage>;
  newAssetId?: () => string;
};
export type IdentityUploadRequest = { userId: string; organizationId: string; kind: IdentityImageKind; file: Uint8Array };
type ProcessingRejection = Extract<ProcessedIdentityImage, { ok: false }>["code"];
export type IdentityUploadResult =
  | { status: "CONFIRMED"; asset: RegisteredIdentityAsset }
  | { status: "REJECTED"; reason: "INVALID_REQUEST" | "OUTPUT_TOO_LARGE" | ProcessingRejection }
  | { status: "ABORTED"; reason: "FORBIDDEN" | "UNAVAILABLE" | "BUSY" }
  | { status: "ABORTED"; reason: "FORBIDDEN" | "CONFLICT" | "UNAVAILABLE"; compensated: boolean };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Vagas em memoria do PROCESSO: protegem a memoria do sharp (pico medido ~130 MiB por imagem no teto adotado).
// Sem fila: quem nao consegue vaga recebe BUSY. Nao substitui limitacao de taxa distribuida (pendente antes da producao).
export function createUploadGate({ maxGlobal, maxPerUser }: { maxGlobal: number; maxPerUser: number }): UploadGate {
  let active = 0;
  const perUser = new Map<string, number>();
  return {
    tryAcquire(userId) {
      const mine = perUser.get(userId) ?? 0;
      if (active >= maxGlobal || mine >= maxPerUser) return null;
      active += 1;
      perUser.set(userId, mine + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        active -= 1;
        const left = (perUser.get(userId) ?? 1) - 1;
        if (left > 0) perUser.set(userId, left); else perUser.delete(userId);
      };
    },
  };
}
export const identityUploadGate = createUploadGate({ maxGlobal: 2, maxPerUser: 1 });

function registrationFailure(code: string): "FORBIDDEN" | "CONFLICT" | "UNAVAILABLE" {
  if (code === "42501") return "FORBIDDEN";
  if (code === "PT409" || code === "40001") return "CONFLICT";
  return "UNAVAILABLE";
}

export async function uploadIdentityImage(deps: IdentityUploadDeps, request: IdentityUploadRequest): Promise<IdentityUploadResult> {
  const { userId, organizationId, kind, file } = request ?? ({} as IdentityUploadRequest);
  if (typeof userId !== "string" || userId.length === 0 || typeof organizationId !== "string" || !uuid.test(organizationId)
      || (kind !== "PROFILE" && kind !== "COVER") || !(file instanceof Uint8Array)) {
    return { status: "REJECTED", reason: "INVALID_REQUEST" };
  }
  const release = deps.gate.tryAcquire(userId);
  if (!release) return { status: "ABORTED", reason: "BUSY" };
  try {
    const access = await deps.canManage(organizationId);
    if (access === "NO") return { status: "ABORTED", reason: "FORBIDDEN" };
    if (access !== "YES") return { status: "ABORTED", reason: "UNAVAILABLE" };
    const processed = await (deps.process ?? processIdentityImage)(file, identityUploadLimits[kind]);
    if (!processed.ok) return { status: "REJECTED", reason: processed.code };
    if (processed.bytes.length > identityMasterMaxBytes) return { status: "REJECTED", reason: "OUTPUT_TOO_LARGE" };
    const writer = await deps.writer();
    if (!writer) return { status: "ABORTED", reason: "UNAVAILABLE" };
    const assetId = (deps.newAssetId ?? randomUUID)();
    const path = `${organizationId}/${assetId}/master.${processed.format === "jpeg" ? "jpg" : processed.format}`;
    // Descricao do CONTEUDO gravado: md5/bytes sao conferidos pelo banco contra eTag/tamanho calculados pelo Storage.
    const description: IdentityObjectDescription = { sha256: createHash("sha256").update(processed.bytes).digest("hex"),
      md5: createHash("md5").update(processed.bytes).digest("hex"), bytes: processed.bytes.length,
      width: processed.width, height: processed.height };
    if (!(await writer.upload(path, processed.bytes, description))) return { status: "ABORTED", reason: "UNAVAILABLE" };
    let outcome: RegisterOutcome;
    try {
      outcome = await deps.register(organizationId, assetId);
    } catch {
      outcome = { ok: false, code: "NETWORK" };
    }
    if (outcome.ok) return { status: "CONFIRMED", asset: outcome.asset };
    // Compensacao: o objeto ainda e orfao do gravador. Se o registro tiver sido confirmado sem resposta, a policy
    // recusa a exclusao (objeto registrado) e o ativo segue a limpeza de nao referenciados.
    let compensated = false;
    try {
      compensated = await writer.remove(path);
    } catch {
      compensated = false;
    }
    return { status: "ABORTED", reason: registrationFailure(outcome.code), compensated };
  } catch {
    return { status: "ABORTED", reason: "UNAVAILABLE" };
  } finally {
    release();
  }
}
