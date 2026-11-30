import { ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";
import { getOrganizationContext } from "@/lib/organizations/context";
import { parseReviewFilter } from "@/lib/reviews/insights";
import { IntelligenceFrame, readIntelligenceParams, type SearchParams } from "../_inteligencia/frame";
import { SourceNote } from "../_inteligencia/parts";
import { ReviewsBoard } from "../_inteligencia/reviews-board";

// Avaliações: SOMENTE as avaliações do Google (nota, distribuição, filtros e lista com respostas).
// Indicadores de negócio ficam na Visão geral; buscas e concorrência em Presença; análises em Relatórios.
export default async function ReviewsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  await getOrganizationContext();
  const { params, state } = readIntelligenceParams(await searchParams);
  const filter = parseReviewFilter(params);
  return (
    <IntelligenceFrame title="Avaliações" path="/app/avaliacoes" state={state}
      description="Leia, filtre e responda o que os clientes disseram no Google."
      banner="Avaliações fictícias. Nenhuma conta Google conectada." compact
      empty={{
        title: "Seu perfil ainda não tem avaliações",
        text: <p>A conexão está ativa (simulada), mas o Google ainda não tem avaliações deste perfil. As primeiras costumam vir de clientes frequentes: peça no balcão e deixe o botão Avaliar no Google no seu Menu Digital.</p>,
        action: <ButtonLink href="/app/nfc/menus">Abrir Menu Digital<Icon name="arrowRight" className="size-4" /></ButtonLink>,
      }}>
      {data => (
        <>
          <ReviewsBoard key={JSON.stringify(filter)} reviews={data.reviews} units={data.units.map(unit => ({ id: unit.id, name: unit.name }))}
            referenceDate={data.referenceDate} initialFilter={filter} />
          <SourceNote>Avaliações, autores e respostas são simulação. Ler e responder pelo painel depende da conexão com o Perfil da Empresa no Google e de acesso aprovado à API: recurso sujeito à validação contratual.</SourceNote>
        </>
      )}
    </IntelligenceFrame>
  );
}
