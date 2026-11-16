import Link from "next/link";
import { Logo, Steps } from "@/components/ui/brand";
import { buttonClass } from "@/components/ui/button";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icons";
import { whatsappHref } from "@/lib/marketing/whatsapp";

// Encerramento integrado (V7, Alternativa B): chamada final + rodapé num único bloco preto de largura total.
// O CTA comercial é o WhatsApp configurado em ADSCOM_WHATSAPP_NUMBER; sem número válido, nenhum link é criado.
// O acesso ao painel aparece só na linha institucional (e na navbar), conforme a sessão.

export function ClosingCta() {
  const whatsapp = whatsappHref(process.env.ADSCOM_WHATSAPP_NUMBER);
  return (
    <section id="contato" aria-labelledby="contato-title" className="relative scroll-mt-16 overflow-hidden bg-ink text-paper">
      <div className="relative mx-auto max-w-7xl px-4 pt-20 pb-16 sm:px-6 lg:px-8 lg:pt-28 lg:pb-20">
        <Steps className="pointer-events-none absolute right-4 bottom-10 hidden h-56 w-72 text-cobalt-500 md:block lg:right-8 lg:h-64 lg:w-80" />
        <div className="relative max-w-2xl">
          <h2 id="contato-title" className="font-display text-[2.25rem] leading-[1.02] font-bold tracking-[-0.04em] text-balance sm:text-[3.5rem]">Coloque seu negócio ao alcance de um toque.</h2>
          <p className="mt-6 text-[1.0625rem] text-graphite-300">Fale com a ADSCOM para montar o seu ecossistema NFC.</p>
          <div className="mt-10">
            {whatsapp ? (
              <a href={whatsapp} target="_blank" rel="noopener noreferrer" className={buttonClass({ variant: "inverse", size: "lg" })}>
                Falar no WhatsApp<span className="sr-only"> (abre em uma nova aba)</span><Icon name="external" className="size-4" />
              </a>
            ) : (
              <p className="inline-flex min-h-11 items-center rounded-full border border-dashed border-graphite-500 px-5 text-aux font-semibold text-graphite-300">
                Canal de contato a definir
              </p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export function ClosingFooter({ panel }: { panel: { href: string; label: string } }) {
  return (
    <footer className="bg-ink text-paper">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-4 border-t border-graphite-700 py-8 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-6">
            <Logo tone="light" size={30} />
            <div className="flex flex-col gap-0.5">
              <p className="text-aux text-graphite-300">Presença e evolução digital</p>
              <p className="text-xs text-graphite-300">CNPJ: 69.956.230/0001-25</p>
            </div>
          </div>
          <Link href={panel.href} prefetch={false}
            className={cx(focusRing, "-mx-2 inline-flex min-h-11 items-center gap-1.5 self-start rounded-md px-2 text-aux font-semibold text-paper underline-offset-4 hover:underline sm:self-auto")}>
            {panel.label}<Icon name="arrowRight" className="size-4" />
          </Link>
        </div>
      </div>
    </footer>
  );
}
