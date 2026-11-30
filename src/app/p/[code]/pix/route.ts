import { handlePixRequest } from "@/lib/nfc/public-pix-endpoint";

// 08F.2: geracao do Pix (BR Code + QR) da placa, somente POST da propria origem. Sem cookies, sem cache.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ code: string }> };

export async function POST(request: Request, context: Context) {
  const { code } = await context.params;
  return handlePixRequest(request, code);
}
