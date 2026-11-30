import type { CompetitorCategory, DemoDataset } from "@/lib/reviews/demo-data";
import { ownCompetitorEntry, unitName } from "@/lib/reviews/insights";
import { CompetitorMap } from "./competitor-map";
import { SectionHeading, SourceNote } from "./parts";

export function CompetitorsSection({ data }: { data: DemoDataset }) {
  const categories = [...new Set(data.competitors.map(item => item.category))] as CompetitorCategory[];
  const origin = unitName(data.units, data.competitorOrigin);
  return (
    <section id="concorrentes" aria-labelledby="concorrencia-titulo" className="scroll-mt-28">
      <SectionHeading id="concorrencia-titulo" title={`Concorrentes ao redor da ${origin}`} tags={["simulated", "concept", "contract"]}
        description="Estabelecimentos parecidos por perto, com nota e volume de avaliações lado a lado. Escolha a categoria e o raio." />
      <div className="rounded-panel border border-graphite-200 bg-white px-4 py-6 shadow-card sm:px-8 sm:py-8">
        <CompetitorMap own={ownCompetitorEntry(data)} originName={origin} competitors={data.competitors} categories={categories} />
      </div>
      <SourceNote>
        Comparação ilustrativa entre estabelecimentos fictícios. Não é ranking do Google, que não publica classificação entre negócios. No produto, estes dados viriam da API de lugares do Google, cujos termos limitam armazenar e exibir informações de terceiros: recurso sujeito à validação contratual.
      </SourceNote>
    </section>
  );
}
