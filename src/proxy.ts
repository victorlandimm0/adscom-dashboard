import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseEnvironment } from "@/lib/supabase/env";
import { clearedPendingCookieOptions, openPendingBlock, pendingBlockCookie, readPendingCookieKey } from "@/lib/nfc/pending-block-cookie";

export async function proxy(request: NextRequest) {
  const { url, publishableKey } = getSupabaseEnvironment();
  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers).forEach(([name, value]) => response.headers.set(name, value));
      },
    },
  });

  // Renova e valida o token antes da renderização. A página valida o usuário novamente.
  const { data: claimsData } = await supabase.auth.getClaims();
  // Pendencia NFC (UNKNOWN): limpeza obrigatoria quando nao puder ser usada pelo proprio ADMIN.
  // A pagina revalida tudo de forma independente; este passo so remove cookies inuteis.
  const pendingRaw = request.cookies.get(pendingBlockCookie)?.value;
  let clearPending = false;
  if (pendingRaw !== undefined) {
    const key = readPendingCookieKey();
    const subject = claimsData?.claims?.sub;
    const opened = key && typeof subject === "string" ? openPendingBlock(pendingRaw, key, subject, Date.now()) : null;
    if (opened?.status !== "VALID") clearPending = true;
    else {
      const roles = await supabase.from("user_global_roles").select("role").eq("user_id", subject).eq("role", "ADMIN_ADSCOM");
      if (roles.error || !roles.data?.length) clearPending = true;
    }
  }
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("Pragma", "no-cache");
  response.headers.set("Expires", "0");
  if (clearPending) response.cookies.set(pendingBlockCookie, "", clearedPendingCookieOptions());
  return response;
}

export const config = {
  matcher: ["/login", "/app/:path*", "/admin/:path*"],
};
