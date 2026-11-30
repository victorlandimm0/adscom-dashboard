import { whatsappHref } from "@/lib/marketing/whatsapp";
import { getOrganizationContext } from "@/lib/organizations/context";
import { createClient } from "@/lib/supabase/server";
import { OrderSummary } from "./order-summary";

// Loja > Resumo da compra (protótipo). As unidades REAIS da empresa (só leitura, sob RLS) aparecem apenas como
// indicação opcional de destino: nenhuma placa é associada a unidade alguma por este fluxo.
export default async function StoreSummaryPage() {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  const { currentOrganization } = await getOrganizationContext();
  let units: { id: string; name: string }[] = [];
  if (currentOrganization) {
    const supabase = await createClient();
    const result = await supabase.from("locations").select("id, name").eq("organization_id", currentOrganization.id).order("name");
    if (!result.error) units = result.data;
  }
  return <OrderSummary units={units} whatsapp={whatsappHref(process.env.ADSCOM_WHATSAPP_NUMBER)} />;
}
