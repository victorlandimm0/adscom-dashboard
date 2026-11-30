// Helpers HTTP das rotas de identidade do Menu Digital (M2.0). SOMENTE SERVIDOR.
// O upload usa uma ROTA PROPRIA (Route Handler) com teto de corpo proprio, para que o limite global das Server Actions
// continue em 1 MB (padrao do Next). Route Handlers nao tem a verificacao de origem das Server Actions: ela e feita aqui.

export type LimitedMultipart = { ok: true; form: FormData } | { ok: false; status: 400 | 413 | 415 };

// Le o corpo multipart com teto: recusa pelo Content-Length declarado SEM ler; em fluxo sem tamanho declarado
// (ou declarado falsamente), interrompe a leitura assim que o teto e ultrapassado.
export async function readLimitedMultipart(request: Request, maxBytes: number): Promise<LimitedMultipart> {
  const contentType = request.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data;\s*boundary=/i.test(contentType)) return { ok: false, status: 415 };
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^[0-9]{1,15}$/.test(declared) || Number(declared) > maxBytes)) return { ok: false, status: 413 };
  if (!request.body) return { ok: false, status: 400 };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return { ok: false, status: 413 };
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  try {
    return { ok: true, form: await new Response(body, { headers: { "content-type": contentType } }).formData() };
  } catch {
    return { ok: false, status: 400 };
  }
}

// Mesma origem, como a verificacao das Server Actions: Origin obrigatorio e igual ao host atendido
// (x-forwarded-host atras de proxy reverso). Sec-Fetch-Site, quando enviado, nao pode ser cruzado.
export function isSameOriginRequest(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || request.headers.get("host");
  if (!origin || origin === "null" || !host) return false;
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

const imageTypes: Record<string, string> = { webp: "image/webp", png: "image/png", jpeg: "image/jpeg" };

// Imagem-mestre servida a usuario autenticado: privada, sem cache compartilhado, sem farejar tipo e sem execucao.
export function identityImageHeaders(format: string): Record<string, string> {
  return {
    "Content-Type": imageTypes[format] ?? "application/octet-stream",
    "Cache-Control": "private, no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Content-Disposition": "inline",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
  };
}
