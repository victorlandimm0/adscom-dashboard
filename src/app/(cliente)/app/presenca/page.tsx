import { getOrganizationContext } from "@/lib/organizations/context";
import { CompetitorsSection } from "../_inteligencia/competition";
import { IntelligenceFrame, readIntelligenceParams, type SearchParams } from "../_inteligencia/frame";
import { SourceNote } from "../_inteligencia/parts";
import { PresenceVisibility } from "../_inteligencia/performance";

// Presença: inteligência de mercado local (Pesquisa, Maps, ações no perfil, termos e concorrentes próximos).
export default async function PresencePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  await getOrganizationContext();
  const { state, period } = readIntelligenceParams(await searchParams);
  return (
    <IntelligenceFrame title="Presença" path="/app/presenca" state={state}
      description="Como o seu negócio aparece na Pesquisa e no Maps do Google, o que as pessoas buscam e quem está por perto."
      empty={{
        title: "Ainda não há dados de presença",
        text: <p>A conexão está ativa (simulada), mas o Google ainda não informou visualizações deste perfil. Perfis recém-verificados costumam levar alguns dias para ter números.</p>,
      }}>
      {data => (
        <div className="grid gap-20 [&>*]:min-w-0">
          <PresenceVisibility data={data} period={period} />
          <CompetitorsSection data={data} />
          <SourceNote>Visualizações, ações, termos e concorrentes são simulação no formato das métricas do Perfil da Empresa e da API de lugares do Google. No produto, dependem de conexão e de acesso aprovado às APIs: recursos sujeitos à validação contratual.</SourceNote>
        </div>
      )}
    </IntelligenceFrame>
  );
}
