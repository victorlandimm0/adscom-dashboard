import { FutureFeature } from "@/components/ui/future";
import { Icon, type IconName } from "@/components/ui/icons";
import { getOrganizationContext } from "@/lib/organizations/context";

// ADSCOM Solutions: softwares especializados por segmento, FUTUROS e conceituais (docs/nfc-produto.md §7 e §14).
// Não fazem parte do Menu Digital nem do que a placa NFC inclui.
const concepts: { icon: IconName; title: string; text: string }[] = [
  { icon: "utensils", title: "Restaurante", text: "Cardápio com fotos, vídeos e preços, e pedidos" },
  { icon: "calendar", title: "Clínica", text: "Rotina de atendimento, em definição" },
];

function SolutionsIllustration() {
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {concepts.map(concept => (
        <li key={concept.title} className="rounded-card border border-graphite-200 bg-white p-5 shadow-card">
          <span className="flex size-10 items-center justify-center rounded-full bg-ink text-paper"><Icon name={concept.icon} className="size-5" /></span>
          <p className="mt-6 font-display text-h3 font-semibold text-ink">{concept.title}</p>
          <p className="mt-1 font-body text-aux text-graphite-600">{concept.text}</p>
          <p className="mt-5 inline-flex rounded-full border border-dashed border-graphite-300 px-2.5 py-0.5 font-body text-xs font-semibold text-graphite-600">Conceito</p>
        </li>
      ))}
      <li className="flex min-h-28 items-center justify-center rounded-card border border-dashed border-graphite-300 p-5 font-body text-aux text-graphite-600 sm:col-span-2">
        Outros segmentos conforme a demanda
      </li>
    </ul>
  );
}

export default async function SolutionsPage() {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  await getOrganizationContext();
  return (
    <FutureFeature title="ADSCOM Solutions" illustration={<SolutionsIllustration />}
      description="Softwares feitos para um tipo de negócio, para quando a rotina pede mais do que um Menu Digital."
      points={[
        "Restaurante: cardápio com fotos, vídeos, descrições e preços, com pedidos e pagamentos.",
        "Clínica: um software próprio para a rotina de atendimento, ainda em definição.",
        "Cada solução é um produto independente e não muda o que a sua placa NFC já inclui.",
      ]}
      status="Em planejamento, sem modelo de cobrança definido. As soluções da ilustração são conceitos, não produtos disponíveis." />
  );
}
