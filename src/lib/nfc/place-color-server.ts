// Etapa 4 ("Chegada"): SUGESTAO de cor a partir de uma imagem de identidade (somente no editor, com a leitura autenticada
// do rascunho). A cor definitiva e confirmada pelo estabelecimento e congelada na publicacao; a pagina publica nunca
// recalcula nada (solucao aprovada em 24/11/2026).
import sharp from "sharp";
import { dominantVividColor } from "./place-color.ts";

export async function placeColorFromBytes(bytes: ArrayBuffer | Uint8Array): Promise<string | null> {
  try {
    const { data, info } = await sharp(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), { limitInputPixels: 4096 * 4096 })
      .resize(48, 48, { fit: "inside" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return dominantVividColor(data, info.channels);
  } catch {
    return null;
  }
}
