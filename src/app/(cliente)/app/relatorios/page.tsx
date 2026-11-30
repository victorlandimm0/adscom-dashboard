import { getOrganizationContext } from "@/lib/organizations/context";
import { PeriodComparison } from "../_inteligencia/comparison";
import { IntelligenceFrame, readIntelligenceParams, type SearchParams } from "../_inteligencia/frame";
import { PlatesSection, UnitsSection } from "../_inteligencia/growth";
import { SourceNote } from "../_inteligencia/parts";
import { HistorySection } from "../_inteligencia/reputation";

// Relatórios: análises detalhadas (comparação entre períodos, evolução histórica, unidades e placas NFC).
export default async function ReportsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  await getOrganizationContext();
  const { state, period } = readIntelligenceParams(await searchParams);
  return (
    <IntelligenceFrame title="Relatórios" path="/app/relatorios" state={state}
      description="Números lado a lado para comparar períodos, unidades e placas, e acompanhar a evolução no tempo."
      empty={{
        title: "Ainda não há histórico para comparar",
        text: <p>A conexão está ativa (simulada), mas ainda não há um período completo de dados. As comparações aparecem depois do primeiro mês conectado.</p>,
      }}>
      {data => (
        <div className="grid gap-20 [&>*]:min-w-0">
          <PeriodComparison data={data} period={period} />
          <HistorySection data={data} />
          <UnitsSection data={data} period={period} />
          <PlatesSection data={data} period={period} />
          <SourceNote>Todos os números desta página são simulação. Os de avaliações e presença seguem o formato das APIs do Google (sujeitas à validação contratual); os das placas dependem de uma contagem de toques que ainda não existe no produto.</SourceNote>
        </div>
      )}
    </IntelligenceFrame>
  );
}
