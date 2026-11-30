import { getOrganizationContext } from "@/lib/organizations/context";
import { OrderList } from "./orders";

// Loja > Meus pedidos (protótipo): pedidos fictícios e os de demonstração desta aba. Nada vem do banco.
export default async function StoreOrdersPage() {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  await getOrganizationContext();
  return <OrderList />;
}
