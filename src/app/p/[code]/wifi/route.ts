import { handleWifiRequest } from "@/lib/nfc/public-wifi-endpoint";

// 08F.3: entrega do Wi-Fi (rede, senha e QR) da placa, somente POST da propria origem. Sem cookies, sem cache.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ code: string }> };

export async function POST(request: Request, context: Context) {
  const { code } = await context.params;
  return handleWifiRequest(request, code);
}
