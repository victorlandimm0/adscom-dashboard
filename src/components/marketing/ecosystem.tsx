import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icons";

// Seção "O Ecossistema": o Menu Digital no centro, a placa de um lado (o cliente toca) e o painel
// do outro (você atualiza). Desenhos em traço, propositalmente mais esquemáticos que o Hero.
// Desenhos e conectores são decorativos (aria-hidden); o conteúdo está no texto de cada parte.
// Abaixo de 1024px (mobile/tablet) a composição empilha com desenhos, espaços e textos mais compactos;
// a partir de lg as classes reproduzem exatamente o desktop aprovado.

const stroke = "border-[1.5px] border-ink";

function PlateLine() {
  return (
    <div className={`flex h-32 w-24 flex-col rounded-2xl bg-white p-3 lg:h-44 lg:w-32 lg:p-3.5 ${stroke}`}>
      <span className="h-1.5 w-8 rounded-full bg-ink lg:w-10" />
      <span className="mt-2 h-1.5 w-12 rounded-full bg-graphite-300 lg:w-16" />
      <Icon name="nfc" className="mt-3 size-7 text-ink lg:mt-4 lg:size-8" strokeWidth={1.6} />
      <div className="mt-auto ml-auto grid size-8 grid-cols-3 gap-[2px] rounded-md p-1 ring-[1.5px] ring-ink lg:size-10 lg:gap-[3px]">
        {[1, 0, 1, 0, 1, 1, 1, 1, 0].map((on, index) => <span key={index} className={on ? "rounded-[1px] bg-ink" : ""} />)}
      </div>
    </div>
  );
}

// "Avaliar no Google", quando visível, é o 1º botão e o único em destaque (preto com estrela lima).
function PhoneLine() {
  return (
    <div className={`flex h-44 w-28 flex-col rounded-[1.5rem] bg-white px-2.5 pt-2 pb-3 lg:h-56 lg:w-32 lg:rounded-[1.75rem] lg:px-3 lg:pt-2.5 lg:pb-4 ${stroke}`}>
      <span className="mx-auto h-1.5 w-7 rounded-full bg-ink lg:w-8" />
      <span className="mx-auto mt-3 h-2 w-14 rounded-full bg-ink lg:mt-4 lg:w-16" />
      <span className="mx-auto mt-1.5 h-1.5 w-16 rounded-full bg-graphite-300 lg:w-20" />
      <span className="mt-3 flex h-5 items-center justify-center gap-1 rounded-md bg-ink lg:mt-4 lg:h-6">
        <svg viewBox="0 0 24 24" className="size-2.5 text-lime" aria-hidden="true"><path fill="currentColor" d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.9Z" /></svg>
        <span className="h-1 w-9 rounded-full bg-paper lg:w-10" />
      </span>
      {[0, 1, 2].map(row => <span key={row} className="mt-1.5 h-4 rounded-md ring-[1.5px] ring-ink/70 lg:h-5" />)}
    </div>
  );
}

// Painel web: navbar clara e lista de placas, como no Dashboard real (esquemático, sem dados).
function PanelLine() {
  return (
    <div className={`flex h-32 w-48 flex-col overflow-hidden rounded-xl bg-white lg:h-40 lg:w-56 ${stroke}`}>
      <div className="flex h-6 items-center gap-2 border-b-[1.5px] border-ink px-2.5 lg:h-7">
        <span className="size-3 rounded-[3px] bg-ink" />
        <span className="h-1.5 w-7 rounded-full bg-ink" />
        <span className="ml-2 h-1 w-5 rounded-full bg-graphite-300" />
        <span className="h-1 w-5 rounded-full bg-graphite-300" />
        <span className="ml-auto size-3 rounded-full ring-[1.5px] ring-ink" />
      </div>
      <div className="flex-1 space-y-1.5 p-2.5 lg:space-y-2 lg:p-3">
        <span className="block h-2 w-16 rounded-full bg-ink" />
        {[true, true, false].map((live, row) => (
          <div key={row} className="flex items-center gap-2 border-t border-graphite-200 pt-1.5 lg:pt-2">
            <span className="h-1.5 w-14 rounded-full bg-graphite-300" />
            <span className={`ml-auto size-1.5 rounded-full ${live ? "bg-lime ring-1 ring-ink" : "ring-1 ring-graphite-500"}`} />
            <span className="h-1.5 w-8 rounded-full bg-graphite-200" />
          </div>
        ))}
      </div>
    </div>
  );
}

// Conector: no mobile, seta vertical curta com o rótulo ao lado; no desktop, seta horizontal com o rótulo acima.
// "forward" aponta para o menu vindo da placa; "backward" aponta para o menu vindo do painel.
function Connector({ label, direction }: { label: string; direction: "forward" | "backward" }) {
  const forward = direction === "forward";
  return (
    <div aria-hidden="true" className="flex flex-row items-center justify-center gap-2 py-3 lg:h-56 lg:flex-col lg:py-0">
      <span className="text-xs font-semibold whitespace-nowrap text-cobalt-500">{label}</span>
      <span className={`relative flex flex-col items-center lg:flex-row ${forward ? "" : "rotate-180"}`}>
        <span className="h-6 w-[1.5px] bg-cobalt-500 lg:h-[1.5px] lg:w-16" />
        <Icon name="chevronDown" className="-mt-2 size-4 text-cobalt-500 lg:mt-0 lg:-ml-2 lg:-rotate-90" strokeWidth={2.2} />
      </span>
    </div>
  );
}

// Texto curto no mobile (mesmas informações, sem redundância); texto completo no desktop aprovado.
// Só uma das versões fica visível (display), então leitores de tela leem apenas uma.
function Part({ art, title, short, text, note }: { art: ReactNode; title: string; short: string; text: string; note: string }) {
  return (
    <article className="flex flex-col items-center text-center">
      <div aria-hidden="true" className="flex w-full justify-center lg:h-56 lg:items-end">{art}</div>
      <h3 className="mt-4 font-display text-h3 font-semibold lg:mt-8">{title}</h3>
      <p className="mt-1.5 max-w-[32ch] text-aux text-graphite-600 sm:text-body lg:hidden">{short}</p>
      <p className="mt-2 hidden max-w-[34ch] text-body text-graphite-600 lg:block">{text}</p>
      <p className="mt-3 hidden max-w-[34ch] text-aux text-graphite-600 lg:block">{note}</p>
    </article>
  );
}

export function EcosystemDiagram() {
  return (
    <figure>
      <div className="grid justify-items-center lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)] lg:items-start lg:gap-x-4">
        <Part art={<PlateLine />} title="A placa"
          short="NFC e QR Code: o cliente aproxima o celular ou aponta a câmera. Cadastrada e ativada pela equipe ADSCOM."
          text="Placa física com NFC e QR Code. O cliente aproxima o celular ou aponta a câmera e chega direto à sua página."
          note="Cadastrada e ativada pela equipe ADSCOM." />
        <Connector label="o cliente toca" direction="forward" />
        <Part art={<PhoneLine />} title="O Menu Digital Inteligente"
          short="Até 10 botões, tema claro ou escuro. “Avaliar no Google”, quando visível, vem primeiro. O público só vê a versão publicada."
          text="Uma página com até 10 botões, tema claro ou escuro, com o nome e a descrição do seu negócio. “Avaliar no Google”, quando visível, vem sempre primeiro."
          note="Só a versão publicada aparece para o público." />
        <Connector label="você atualiza" direction="backward" />
        <Part art={<PanelLine />} title="O painel"
          short="Edite, pré-visualize e publique o menu. Troque o destino sem trocar a placa. Acesso individual da sua empresa."
          text="Veja suas placas, edite o rascunho do menu, pré-visualize e publique. Troque o destino quando quiser, sem trocar a placa."
          note="Acesso individual para a sua empresa." />
      </div>
      <figcaption className="sr-only">Esquema do ecossistema: a placa leva o cliente ao Menu Digital, e o painel atualiza o Menu Digital.</figcaption>
    </figure>
  );
}
