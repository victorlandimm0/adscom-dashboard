// Adaptadores Supabase do upload de identidade (M1.7). SOMENTE SERVIDOR.
// - Gravador: usuario de Auth SEM vinculo (M1.6). Credencial so em variaveis de servidor
//   (NFC_IDENTITY_WRITER_EMAIL/PASSWORD), nunca NEXT_PUBLIC_*, nunca em log. Sessao em memoria do processo,
//   renovada perto do vencimento; qualquer falha FECHA o upload (null) sem afetar o restante do sistema.
// - Usuario: autorizacao previa e registro com o JWT DELE (RLS e can_manage no banco); nenhuma chave privilegiada.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseEnvironment } from "../supabase/env.ts";
import type { IdentityObjectDescription, IdentityUploadDeps, IdentityWriter, RegisterOutcome, RegisteredIdentityAsset } from "./identity-upload.ts";

const bucket = "nfc-identity-masters";
const contentTypes: Record<string, string> = { webp: "image/webp", png: "image/png", jpg: "image/jpeg" };

export function createIdentityWriter(client: SupabaseClient): IdentityWriter {
  const storage = () => client.storage.from(bucket);
  return {
    async upload(path: string, bytes: Uint8Array, description: IdentityObjectDescription) {
      const contentType = contentTypes[path.slice(path.lastIndexOf(".") + 1)];
      if (!contentType) return false;
      // Sem upsert: um asset_id novo por pedido; sobrescrever e negado tambem pela policy (nenhum UPDATE).
      const { error } = await storage().upload(path, bytes, { contentType, upsert: false, metadata: { ...description } });
      return !error;
    },
    async remove(path: string) {
      const { data, error } = await storage().remove([path]);
      return !error && Array.isArray(data) && data.length === 1;
    },
  };
}

let session: { client: SupabaseClient; expiresAt: number } | null = null;
let signingIn: Promise<SupabaseClient | null> | null = null;

async function signInWriter(): Promise<SupabaseClient | null> {
  const email = process.env.NFC_IDENTITY_WRITER_EMAIL;
  const password = process.env.NFC_IDENTITY_WRITER_PASSWORD;
  if (!email || !password) return null;
  const { url, publishableKey } = getSupabaseEnvironment();
  const client = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) return null;
  session = { client, expiresAt: (data.session.expires_at ?? 0) * 1000 };
  return client;
}

// Cliente do gravador ou null (credencial ausente/invalida, Auth indisponivel). Nunca lanca, nunca registra segredos.
export async function getServerIdentityWriter(): Promise<IdentityWriter | null> {
  try {
    if (session && session.expiresAt - Date.now() > 60_000) return createIdentityWriter(session.client);
    session = null;
    signingIn ??= signInWriter().finally(() => { signingIn = null; });
    const client = await signingIn;
    return client ? createIdentityWriter(client) : null;
  } catch {
    session = null;
    return null;
  }
}

// Somente testes locais: descarta a sessao em memoria (troca de credencial no mesmo processo).
export function resetServerIdentityWriterForTests() {
  session = null;
}

export function userUploadDeps(client: SupabaseClient): Pick<IdentityUploadDeps, "canManage" | "register"> {
  return {
    async canManage(organizationId) {
      // Pre-checagem barata (RLS: membro CLIENTE ou ADMIN ve a empresa). A decisao final e do registro no banco.
      const { data, error } = await client.from("organizations").select("id").eq("id", organizationId).maybeSingle();
      if (error) return "UNAVAILABLE";
      return data ? "YES" : "NO";
    },
    async register(organizationId, assetId): Promise<RegisterOutcome> {
      const { data, error } = await client.rpc("nfc_register_identity_asset", { organization_id: organizationId, asset_id: assetId });
      if (error) return { ok: false, code: error.code ?? "UNKNOWN" };
      const body = data as { outcome?: unknown; asset?: RegisteredIdentityAsset } | null;
      const outcome = body?.outcome;
      const asset = body?.asset;
      if ((outcome === "COMMITTED" || outcome === "IDEMPOTENT_REPLAY") && asset) return { ok: true, asset };
      return { ok: false, code: "UNEXPECTED" };
    },
  };
}
