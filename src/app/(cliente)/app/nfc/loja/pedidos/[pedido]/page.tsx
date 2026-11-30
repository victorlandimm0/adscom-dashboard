import { getOrganizationContext } from "@/lib/organizations/context";
import { OrderDetail } from "../orders";

// Loja > Detalhe do pedido (protótipo). O identificador só procura entre pedidos fictícios e os desta aba.
export default async function StoreOrderPage({ params }: { params: Promise<{ pedido: string }> }) {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  await getOrganizationContext();
  const { pedido } = await params;
  return <OrderDetail id={decodeURIComponent(pedido).slice(0, 40)} />;
}
