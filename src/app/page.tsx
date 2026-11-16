import type { Metadata, Viewport } from "next";
import { createClient } from "@/lib/supabase/server";
import { parseSiteUrl } from "@/lib/marketing/site-url";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icons";
import { ProductStage } from "@/components/marketing/mockups";
import { EcosystemDiagram } from "@/components/marketing/ecosystem";
import { HowItWorksRail } from "@/components/marketing/how-it-works";
import { MenuFeatureList, MenuUpdateDemo } from "@/components/marketing/menu-update";
import { ProductSheet } from "@/components/marketing/product-sheet";
import { FaqList } from "@/components/marketing/faq";
import { ClosingCta, ClosingFooter } from "@/components/marketing/closing";
import { SiteHeader } from "@/components/marketing/site-header";
import { QueroMinhaPlaca } from "@/components/marketing/cta";

// Página comercial pública do ADSCOM NFC (entrada do site). Sem carrinho, checkout ou pagamento:
// o CTA leva ao contato. Preço, medidas e canal de contato ainda não foram definidos e aparecem sinalizados.
const title = "ADSCOM NFC — placa, Menu Digital e painel";
const description = "Placa NFC com QR Code, Menu Digital Inteligente e painel de gerenciamento, sem mensalidade.";
const shareImage = { url: "/og/adscom-nfc.png", width: 1200, height: 630, alt: "ADSCOM: Um toque abre o seu negócio inteiro. Sem mensalidade." };

// Metadados de compartilhamento só desta página (o Dashboard mantém os seus). Sem ADSCOM_SITE_URL válido
// não há domínio definitivo: nada de URL absoluta, imagem de compartilhamento ou canônica inventadas.
export function generateMetadata(): Metadata {
  const site = parseSiteUrl(process.env.ADSCOM_SITE_URL);
  return {
    title,
    description,
    ...(site && { metadataBase: site, alternates: { canonical: "/" } }),
    openGraph: { type: "website", locale: "pt_BR", siteName: "ADSCOM", title, description, ...(site && { url: "/", images: [shareImage] }) },
    twitter: { card: site ? "summary_large_image" : "summary", title, description, ...(site && { images: [shareImage] }) },
  };
}

// Cor da barra do navegador no celular: branco, igual à navbar da página.
export const viewport: Viewport = { themeColor: "#ffffff" };

// Só decide o rótulo do link (Entrar × Ir para o painel). Não concede acesso: /login e /app
// continuam com a própria verificação de sessão e redirecionamentos. Falha de leitura = visitante.
async function hasSession(): Promise<boolean> {
  try {
    const { data: { user }, error } = await (await createClient()).auth.getUser();
    return !error && Boolean(user);
  } catch {
    return false;
  }
}

const h2 = "font-display text-[2.25rem] leading-[1.04] font-bold tracking-[-0.04em] text-balance sm:text-[3rem]";

export default async function HomePage() {
  const signedIn = await hasSession();
  const panel = signedIn ? { href: "/app", label: "Ir para o painel" } : { href: "/login", label: "Entrar" };

  return (
    <div className="bg-paper font-body text-ink">
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-field focus:bg-white focus:px-4 focus:py-3 focus:font-semibold">Pular para o conteúdo</a>

      <SiteHeader panel={panel} />

      <main id="conteudo">
        {/* Hero */}
        {/* Hero (Direção A, "palco claro"): título como elemento forte; placa e celular como objetos reais sobre superfície clara.
            Celular: título → CTAs → cena (placa sempre visível) → benefícios. Desktop: texto à esquerda, cena à direita. */}
        <section aria-labelledby="hero-title" className="mx-auto grid max-w-7xl gap-x-16 overflow-x-clip px-4 pt-10 pb-20 sm:px-6 sm:pt-14 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:grid-rows-[auto_auto] lg:px-8 lg:pt-20 lg:pb-28">
          <div className="lg:col-start-1 lg:row-start-1 lg:self-end">
            <h1 id="hero-title" className="font-display text-[2.5rem] leading-[0.98] font-extrabold tracking-[-0.045em] text-balance sm:text-[4rem] xl:text-[5rem]">
              Um toque abre o seu negócio inteiro.
            </h1>
            <p className="mt-6 max-w-[42ch] text-[1.0625rem] leading-relaxed text-graphite-600 sm:mt-7 sm:text-[1.125rem]">
              A placa NFC é só a porta. Atrás dela, um Menu Digital Inteligente com os links do seu estabelecimento e um painel para você trocar tudo quando quiser, sem trocar a placa.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 sm:mt-9">
              <QueroMinhaPlaca size="lg" />
              <a href="#como-funciona" className={cx(focusRing, "inline-flex min-h-11 items-center rounded-md text-body font-semibold text-ink underline decoration-graphite-300 underline-offset-[6px] transition-colors duration-150 hover:decoration-ink")}>Ver como funciona</a>
            </div>
          </div>

          <figure className="mt-12 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-0 lg:self-center">
            <ProductStage />
            <figcaption className="mt-8 text-center text-xs text-graphite-600">Ilustração da placa NFC e do Menu Digital, com estabelecimento fictício.</figcaption>
          </figure>

          <ul className="mt-10 flex flex-wrap gap-x-6 gap-y-2 text-aux font-medium text-graphite-600 lg:col-start-1 lg:row-start-2 lg:self-start">
            <li className="flex items-center gap-2"><span aria-hidden="true" className="size-2 rounded-full bg-lime ring-2 ring-ink" />Sem mensalidade</li>
            <li className="flex items-center gap-2"><Icon name="nfc" className="size-4 text-graphite-600" />NFC e QR Code</li>
            <li className="flex items-center gap-2"><Icon name="check" className="size-4 text-graphite-600" />Abre no navegador, sem aplicativo</li>
          </ul>
        </section>

        {/* Ecossistema */}
        <section id="ecossistema" aria-labelledby="ecossistema-title" className="scroll-mt-16 border-y border-graphite-200 bg-white">
          {/* Alternativa 1, "o menu no centro": placa → menu ← painel. */}
          <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8 lg:py-28">
            <h2 id="ecossistema-title" className={cx(h2, "mx-auto max-w-3xl text-center")}>Três partes. Uma experiência.</h2>
            <div className="mt-10 lg:mt-20"><EcosystemDiagram /></div>
            <p className="mt-12 flex flex-wrap items-baseline justify-center gap-x-4 gap-y-2 border-t border-graphite-200 pt-8 text-center lg:mt-20">
              <span className="flex items-center gap-3 font-display text-[1.75rem] font-bold tracking-[-0.03em]"><span aria-hidden="true" className="size-2.5 rounded-full bg-lime ring-2 ring-ink" />Sem mensalidade.</span>
              <span className="text-body text-graphite-600">Placa, Menu Digital e gerenciamento no painel, sem cobrança recorrente por este produto.</span>
            </p>
          </div>
        </section>

        {/* Como funciona */}
        {/* V3, "trilho horizontal com responsáveis": cabeçalho em linha e as quatro etapas num trilho. */}
        <section id="como-funciona" aria-labelledby="como-title" className="mx-auto max-w-7xl scroll-mt-16 px-4 py-16 sm:px-6 sm:py-20 lg:px-8 lg:py-28">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between lg:gap-16">
            <h2 id="como-title" className={cx(h2, "max-w-2xl")}>Do balcão ao celular em quatro passos.</h2>
            <p className="max-w-sm text-[1.0625rem] leading-relaxed text-graphite-600 lg:pb-1">Nada vai ao ar sem a sua confirmação: cada publicação é revisada antes.</p>
          </div>
          <div className="mt-10 lg:mt-16"><HowItWorksRail /></div>
        </section>

        {/* Menu Digital */}
        <section id="menu-digital" aria-labelledby="menu-title" className="scroll-mt-16 bg-ink text-paper">
          {/* V4, "a mesma placa, uma nova versão": demonstração estática e lista compacta dos recursos. */}
          <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8 lg:py-28">
            <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between lg:gap-16">
              <h2 id="menu-title" className={cx(h2, "max-w-2xl")}>Troque o link, não a placa.</h2>
              <p className="max-w-sm text-[1.0625rem] leading-relaxed text-graphite-300 lg:pb-1">Edite o rascunho, revise e publique: a placa continua a mesma.</p>
            </div>
            <div className="mt-10 lg:mt-16"><MenuUpdateDemo /></div>
            <div className="mt-10 lg:mt-16"><MenuFeatureList /></div>
          </div>
        </section>

        {/* Ficha + dúvidas */}
        {/* V5: Ficha e Perguntas em regiões próprias (cada uma com seu título); lado a lado no desktop. */}
        <div id="duvidas" className="mx-auto grid max-w-7xl scroll-mt-16 gap-16 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:gap-20 lg:px-8 lg:py-28">
          <section aria-labelledby="ficha-title">
            <h2 id="ficha-title" className={h2}>O que você recebe</h2>
            <div className="mt-10"><ProductSheet /></div>
          </section>
          <section aria-labelledby="duvidas-title">
            <h2 id="duvidas-title" className={h2}>Perguntas frequentes</h2>
            <div className="mt-10"><FaqList /></div>
          </section>
        </div>

        {/* V7, "encerramento integrado": chamada final (com WhatsApp configurável) e rodapé no mesmo bloco preto. */}
        <ClosingCta />
      </main>

      <ClosingFooter panel={panel} />
    </div>
  );
}
