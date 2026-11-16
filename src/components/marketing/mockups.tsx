import { LogoMark } from "@/components/ui/brand";
import { Icon } from "@/components/ui/icons";

// Ilustrações da página comercial. Estabelecimento e links são fictícios e sinalizados na legenda.
// Medidas em "em": o contêiner define o tamanho da cena (menor no celular, maior no desktop) sem duplicar markup.

function Star({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
      <path fill="currentColor" d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.9Z" />
    </svg>
  );
}

// Placa física em preto fosco: reflexo diagonal discreto, aresta clara de 1px e sombra em duas camadas.
export function PlateMockup() {
  return (
    <div className="relative flex h-[18em] w-[13em] flex-col overflow-hidden rounded-[1.5em] bg-[linear-gradient(155deg,#1e2129_0%,#0b0c10_42%,#030407_100%)] p-[1.4em] text-paper shadow-[inset_0_1px_0_rgb(255_255_255/0.14),inset_0_0_0_1px_rgb(255_255_255/0.06),0_0.25em_0.6em_rgb(3_4_7/0.22),0_1.6em_2.8em_-1em_rgb(3_4_7/0.45)]">
      <span aria-hidden="true" className="pointer-events-none absolute -top-1/4 -left-1/2 h-[150%] w-[60%] rotate-[24deg] bg-[linear-gradient(90deg,transparent,rgb(255_255_255/0.07),transparent)]" />
      <div className="relative flex items-center gap-[0.5em]">
        <LogoMark size={22} className="h-[1.5em] w-[1.5em]" />
        <span className="font-display text-[0.75em] font-extrabold tracking-[0.02em]">ADSCOM</span>
      </div>
      <p className="relative mt-[1.6em] font-display text-[1.25em] leading-[1.1] font-bold">Aproxime o celular</p>
      <Icon name="nfc" className="animate-nfc-pulse relative mt-[0.9em] h-[2.75em] w-[2.75em] origin-left text-lime" />
      <div className="relative mt-auto flex items-end justify-between gap-[0.5em]">
        <span className="text-[0.625em] text-graphite-500">ou aponte a câmera</span>
        <div className="grid h-[3.5em] w-[3.5em] grid-cols-4 gap-[0.18em] rounded-[0.5em] bg-paper p-[0.4em]">
          {[1, 0, 1, 1, 0, 1, 0, 1, 1, 1, 0, 0, 1, 0, 1, 1].map((on, index) => <span key={index} className={on ? "rounded-[1px] bg-ink" : ""} />)}
        </div>
      </div>
    </div>
  );
}

// Celular com o Menu Digital: "Avaliar no Google", quando visível, é sempre o 1º botão e o único em destaque.
export function MenuPhoneMockup() {
  const others = ["Cardápio", "Reservar uma mesa", "Nosso site"];
  return (
    <div className="w-[15em] rounded-[2.4em] bg-ink p-[0.45em] shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08),0_0.3em_0.8em_rgb(3_4_7/0.18),0_2.2em_3.6em_-1.4em_rgb(3_4_7/0.5)]">
      <div className="flex min-h-[26em] flex-col rounded-[2em] bg-paper px-[1em] pt-[0.7em] pb-[1.1em] text-ink">
        <span aria-hidden="true" className="mx-auto h-[0.9em] w-[4em] rounded-full bg-ink" />
        <p className="mt-[1.6em] text-center font-display text-[1.125em] font-extrabold tracking-[-0.02em]">Café Exemplo</p>
        <p className="mt-[0.4em] text-center text-[0.75em] text-graphite-600">Cafés especiais e pães artesanais</p>
        <ul className="mt-[1.5em] space-y-[0.6em]">
          <li className="flex items-center justify-center gap-[0.5em] rounded-[0.75em] bg-ink px-[0.75em] py-[0.95em] text-[0.8125em] font-bold text-paper">
            <Star className="h-[1.1em] w-[1.1em] text-lime" />Avaliar no Google
          </li>
          {others.map(label => (
            <li key={label} className="rounded-[0.75em] border border-graphite-200 bg-white px-[0.75em] py-[0.75em] text-center text-[0.8125em] font-semibold">{label}</li>
          ))}
        </ul>
        <p className="mt-auto pt-[1.5em] text-center text-[0.5625em] font-medium text-graphite-600">Powered by ADSCOM</p>
      </div>
    </div>
  );
}

// Cena do Hero: placa à frente, celular atrás, sobre uma superfície clara com luz suave e sombra de contato.
// Decorativa para leitores de tela; o contexto vem da legenda (figcaption) da página.
export function ProductStage() {
  return (
    <div aria-hidden="true" className="relative mx-auto w-fit text-[10.5px] sm:text-[13px] lg:text-[14px] xl:text-[16px]">
      <span className="pointer-events-none absolute -inset-x-[6em] -top-[4em] -bottom-[3em] bg-[radial-gradient(closest-side,#ffffff,rgb(255_255_255/0))]" />
      <span className="pointer-events-none absolute right-[2em] -bottom-[0.8em] left-[1em] h-[2.2em] rounded-[50%] bg-ink/20 blur-[1em]" />
      <div className="relative flex items-end">
        <div className="relative z-10 -mr-[3em] mb-[1.5em]"><PlateMockup /></div>
        <MenuPhoneMockup />
      </div>
    </div>
  );
}
