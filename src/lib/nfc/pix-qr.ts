// 08F.2: QR do Pix gerado no SERVIDOR (decisao aprovada). Devolve so a matriz como caminho SVG de modulos 1x1
// (numeros e letras fixas), desenhada no navegador por DOM: sem imagem, sem blob: e sem HTML vindo da rede.
// Parametros recomendados na especificacao: correcao M, preto sobre branco, margem de 4 modulos (aplicada no desenho).
import qrcode from "qrcode-generator";

export type PixQr = { size: number; d: string };

export function pixQrMatrix(payload: unknown): PixQr {
  // BR Code e ASCII imprimivel; o limite cobre o maior payload valido do perfil estatico com folga.
  if (typeof payload !== "string" || !payload.length || payload.length > 512 || /[^\x20-\x7e]/.test(payload)) throw new Error("PIX_QR_INVALID");
  const qr = qrcode(0, "M");
  qr.addData(payload, "Byte");
  qr.make();
  const size = qr.getModuleCount();
  let d = "";
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  return { size, d };
}
