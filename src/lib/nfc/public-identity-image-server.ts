// Adaptadores de SERVIDOR da entrega publica da imagem de identidade (M3.1).
// - Banco: pool unico do executor do resolvedor (mesmos limites H6); current_user prova a credencial do executor.
// - Storage: identidade LEITORA (usuario de Auth sem vinculo nem papel, M3.0), credencial so em variaveis de servidor
//   (NFC_IDENTITY_READER_EMAIL/PASSWORD), sessao em memoria renovada antes do vencimento; qualquer falha fecha (null).
// Nenhum segredo, caminho ou erro detalhado e registrado ou devolvido. Nunca service_role.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseEnvironment } from "../supabase/env.ts";
import { resolverExecutorRole, resolverPool } from "./public-resolver.ts";
import { readResolvedImage, type IdentityImageDeps } from "./public-identity-image.ts";

const bucket = "nfc-identity-masters";

export const resolveIdentityImageFromDatabase: IdentityImageDeps["resolve"] = async (code, part, version) => {
  const pool = resolverPool();
  if (!pool) return { status: "ERROR" };
  const result = await pool.query({ text: "select current_user as executor, nfc_private.resolve_plate_identity_image($1, $2, $3) as image",
    values: [code, part, version] });
  const row = result.rows[0] as { executor?: unknown; image?: unknown } | undefined;
  if (!row || row.executor !== resolverExecutorRole) return { status: "ERROR" };
  if (row.image === null) return { status: "NONE" };
  const image = readResolvedImage(row.image, version);
  return image ? { status: "OK", image } : { status: "ERROR" };
};

let session: { client: SupabaseClient; expiresAt: number } | null = null;
let signingIn: Promise<SupabaseClient | null> | null = null;

async function signInReader(): Promise<SupabaseClient | null> {
  const email = process.env.NFC_IDENTITY_READER_EMAIL;
  const password = process.env.NFC_IDENTITY_READER_PASSWORD;
  if (!email || !password) return null;
  const { url, publishableKey } = getSupabaseEnvironment();
  const client = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) return null;
  session = { client, expiresAt: (data.session.expires_at ?? 0) * 1000 };
  return client;
}

async function readerClient(): Promise<SupabaseClient | null> {
  try {
    if (session && session.expiresAt - Date.now() > 60_000) return session.client;
    session = null;
    signingIn ??= signInReader().finally(() => { signingIn = null; });
    return await signingIn;
  } catch {
    session = null;
    return null;
  }
}

// Bytes do objeto (somente os de publicacoes vigentes passam pela policy da leitora) ou null.
export const readIdentityObjectAsReader: IdentityImageDeps["read"] = async (object) => {
  const client = await readerClient();
  if (!client) return null;
  const { data, error } = await client.storage.from(bucket).download(object);
  if (error || !data) {
    // Sessao possivelmente revogada/expirada: a proxima chamada autentica de novo.
    session = null;
    return null;
  }
  return new Uint8Array(await data.arrayBuffer());
};

// Somente testes locais: descarta a sessao em memoria.
export function resetIdentityReaderForTests() {
  session = null;
}
