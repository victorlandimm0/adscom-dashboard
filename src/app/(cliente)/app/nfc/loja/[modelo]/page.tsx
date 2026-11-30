import { notFound } from "next/navigation";
import { isModelId, modelById } from "@/lib/nfc/store/catalog";
import { getOrganizationContext } from "@/lib/organizations/context";
import { ModelDetail } from "./model-detail";

// Loja > Detalhe do modelo (protótipo). Só modelos do catálogo; qualquer outro endereço é 404.
export default async function StoreModelPage({ params }: { params: Promise<{ modelo: string }> }) {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  await getOrganizationContext();
  const { modelo } = await params;
  if (!isModelId(modelo)) notFound();
  return <ModelDetail modelId={modelById(modelo).id} />;
}
