import { Icon } from "@/components/ui/icons";
import { whatsappHref } from "@/lib/marketing/whatsapp";
import { MAX_PLATES_PER_ORDER } from "@/lib/nfc/store/pricing";
import { getOrganizationContext } from "@/lib/organizations/context";
import { CatalogGrid } from "./catalog-grid";
import { PriceLadder } from "./parts";

// Loja > Catálogo (protótipo). Os três modelos têm o mesmo preço-base; a faixa vem da quantidade total do pedido.
export default async function StoreCatalogPage() {
  // A página também valida sessão/contexto; o layout não é a barreira de autorização.
  await getOrganizationContext();
  const whatsapp = whatsappHref(process.env.ADSCOM_WHATSAPP_NUMBER);
  return (
    <div className="grid gap-12">
      <section aria-labelledby="catalogo-titulo" className="grid gap-8 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:items-end [&>*]:min-w-0">
        <div>
          <h2 id="catalogo-titulo" className="font-display text-[2rem] leading-[1.05] font-bold tracking-[-0.04em] text-ink sm:text-[2.5rem]">Placas ADSCOM NFC</h2>
          <p className="mt-3 max-w-md font-body text-[1.0625rem] leading-relaxed text-graphite-700">
            Os três modelos têm o mesmo preço. As placas adicionais ficam mais baratas conforme a quantidade total do pedido.
          </p>
          <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-2 font-body text-xs font-semibold text-graphite-700">
            <li className="flex items-center gap-1.5"><Icon name="check" className="size-4 text-cobalt-500" />Menu Digital Inteligente incluído, sem mensalidade</li>
            <li className="flex items-center gap-1.5"><Icon name="check" className="size-4 text-cobalt-500" />Até {MAX_PLATES_PER_ORDER} placas por pedido</li>
            <li className="flex items-center gap-1.5"><Icon name="info" className="size-4 text-graphite-500" />Valores sem frete</li>
          </ul>
        </div>
        <PriceLadder quantity={0} />
      </section>

      <CatalogGrid />

      <section aria-labelledby="especial-titulo" className="flex flex-col gap-4 rounded-panel bg-ink px-6 py-6 text-paper sm:flex-row sm:items-center sm:justify-between sm:px-8">
        <div>
          <h2 id="especial-titulo" className="font-display text-h3 font-semibold">Precisa de mais de {MAX_PLATES_PER_ORDER} placas?</h2>
          <p className="mt-1 max-w-xl font-body text-aux text-graphite-300">Pedidos maiores passam pelo atendimento especial, com as mesmas condições comerciais.</p>
        </div>
        {whatsapp ? (
          <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-paper px-5 font-body text-aux font-semibold text-ink transition-transform duration-150 active:scale-[0.97]">
            Falar no WhatsApp<span className="sr-only"> (abre em uma nova aba)</span><Icon name="external" className="size-4" />
          </a>
        ) : (
          <p className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-dashed border-graphite-500 px-5 font-body text-aux font-semibold text-graphite-300">Canal de contato a definir</p>
        )}
      </section>
    </div>
  );
}
