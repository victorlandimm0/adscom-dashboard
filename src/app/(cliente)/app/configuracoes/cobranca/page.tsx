import { FuturePanel } from "@/components/ui/future";
import { Icon } from "@/components/ui/icons";
import { getOrganizationContext } from "@/lib/organizations/context";
import { SettingsFrame } from "../settings-frame";

// Configurações > Cobrança (Etapa 2): FUTURO. Nenhum pagamento, plano ou fatura existe no sistema.
// Fatos de docs/nfc-produto.md §7: o Menu Digital vem incluído na compra da placa (sem mensalidade);
// o ADSCOM Agent é o único produto com mensalidade prevista; preços não estão definidos.
const rows = [
  { month: "Março", product: "ADSCOM Agent", state: "Paga" },
  { month: "Abril", product: "ADSCOM Agent", state: "Em aberto" },
];

function BillingIllustration() {
  return (
    <ul className="divide-y divide-graphite-100 rounded-field border border-graphite-200 bg-white">
      {rows.map(row => (
        <li key={row.month} className="flex items-center gap-3 px-3 py-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-graphite-100 text-ink"><Icon name="calendar" className="size-4" /></span>
          <span className="min-w-0 flex-1">
            <span className="block font-body text-aux font-semibold text-ink">{row.month}</span>
            <span className="block font-body text-xs text-graphite-600">{row.product}</span>
          </span>
          <span className="hidden font-body text-aux text-graphite-500 sm:inline">R$ —</span>
          <span className="shrink-0 rounded-full bg-graphite-100 px-2 py-0.5 font-body text-xs font-semibold text-graphite-700">{row.state}</span>
        </li>
      ))}
    </ul>
  );
}

export default async function BillingSettingsPage() {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  const { currentOrganization } = await getOrganizationContext();
  return (
    <SettingsFrame current="cobranca" hasOrganization={Boolean(currentOrganization)}>
      <section aria-labelledby="cobranca-hoje" className="max-w-2xl">
        <h2 id="cobranca-hoje" className="font-display text-h3 font-semibold text-ink">Como funciona hoje</h2>
        <ul className="mt-4 divide-y divide-graphite-200 border-y border-graphite-200">
          <li className="flex gap-4 py-4">
            <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-ink text-paper"><Icon name="nfc" className="size-[1.125rem]" /></span>
            <p className="font-body text-aux leading-relaxed text-graphite-700"><span className="font-semibold text-ink">ADSCOM NFC.</span> O Menu Digital vem incluído na compra da placa, com os recursos que chegarem depois. Não há mensalidade.</p>
          </li>
          <li className="flex gap-4 py-4">
            <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-graphite-100 text-ink"><Icon name="agent" className="size-[1.125rem]" /></span>
            <p className="font-body text-aux leading-relaxed text-graphite-700"><span className="font-semibold text-ink">ADSCOM Agent.</span> Será o produto com mensalidade, contratado à parte. Ainda não está disponível.</p>
          </li>
        </ul>
      </section>

      <div className="mt-12">
        <FuturePanel title="Faturas e pagamento" illustration={<BillingIllustration />}>
          <p>Quando houver um produto com mensalidade, as faturas e a forma de pagamento aparecem aqui.</p>
          <p className="text-xs text-graphite-600">Nenhuma cobrança é feita por este painel. Meses, situações e valores da ilustração são fictícios.</p>
        </FuturePanel>
      </div>
    </SettingsFrame>
  );
}
