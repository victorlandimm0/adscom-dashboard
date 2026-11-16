import { Icon } from "@/components/ui/icons";

// Seção "Menu Digital Inteligente" (V4, Alternativa A): a mesma placa, uma nova versão do menu.
// Demonstração estática de uma regra real: o rascunho é publicado e as placas passam a mostrar a nova versão.
// Desenhos em traço claro sobre o preto (mesma linguagem do Ecossistema, invertida). Exemplo fictício.

const features = [
  { title: "Avaliação em destaque", text: "“Avaliar no Google”, quando visível, abre o menu em primeiro lugar e com mais destaque." },
  { title: "Até 10 botões", text: "Os links do seu negócio em uma página, com tema claro ou escuro." },
  { title: "Rascunho privado", text: "Edite com calma: o público só vê a versão publicada." },
  { title: "Pré-visualização fiel", text: "Veja exatamente o que o cliente verá antes de publicar." },
  { title: "Uma publicação, várias placas", text: "As placas que usam o menu acompanham cada nova versão." },
  { title: "Segurança dos destinos", text: "Links bloqueados pela ADSCOM por segurança deixam de ser exibidos." },
];

function Star() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" className="size-2.5 shrink-0 text-lime"><path fill="currentColor" d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.9Z" /></svg>;
}

function PlateOutline() {
  return (
    <div className="flex h-28 w-20 flex-col rounded-xl border-[1.5px] border-paper/85 p-2.5 lg:h-52 lg:w-36 lg:rounded-2xl lg:p-3.5">
      <span className="h-1.5 w-7 rounded-full bg-paper/85 lg:w-10" />
      <Icon name="nfc" className="mt-2.5 size-6 text-paper lg:mt-5 lg:size-9" strokeWidth={1.6} />
      <div className="mt-auto ml-auto grid size-7 grid-cols-3 gap-[2px] rounded-md p-1 ring-[1.5px] ring-paper/85 lg:size-10">
        {[1, 0, 1, 0, 1, 1, 1, 1, 0].map((on, index) => <span key={index} className={on ? "rounded-[1px] bg-paper/85" : ""} />)}
      </div>
    </div>
  );
}

// Versão do menu: "Avaliar no Google" é sempre o 1º botão (preenchido); os demais em contorno.
function MenuVersion({ buttons, added }: { buttons: string[]; added?: string }) {
  return (
    <div className="flex h-52 w-[8.5rem] flex-col rounded-[1.6rem] border-[1.5px] border-paper/85 px-2.5 pt-2 pb-3 lg:h-80 lg:w-48 lg:rounded-[1.9rem] lg:px-3.5">
      <span className="mx-auto h-1.5 w-7 rounded-full bg-paper/85 lg:w-9" />
      <span className="mx-auto mt-3 text-[0.6875rem] font-semibold lg:mt-5 lg:text-[0.8125rem]">Café Exemplo</span>
      <span className="mt-3 flex h-7 items-center justify-center gap-1 rounded-md bg-paper text-[0.625rem] font-bold text-ink lg:mt-4 lg:h-9 lg:text-xs"><Star />Avaliar no Google</span>
      {buttons.map(label => (
        <span key={label} className="mt-1.5 flex h-6 items-center justify-center rounded-md text-[0.625rem] ring-[1.5px] ring-paper/60 lg:mt-2 lg:h-8 lg:text-xs">{label}</span>
      ))}
      {added && (
        <span className="relative mt-1.5 flex h-6 items-center justify-center rounded-md text-[0.625rem] font-semibold ring-[1.5px] ring-lime lg:mt-2 lg:h-8 lg:text-xs">
          {added}
          <span className="absolute -top-2 right-1.5 rounded-full bg-lime px-1.5 text-[0.5625rem] leading-4 font-bold text-ink">novo</span>
        </span>
      )}
    </div>
  );
}

// Painel ADSCOM: onde a nova versão é editada, revisada e publicada (a publicação não acontece entre celulares).
function PanelOutline({ small = false }: { small?: boolean }) {
  return (
    <div className={`flex shrink-0 flex-col overflow-hidden rounded-lg border-[1.5px] border-paper/85 ${small ? "h-9 w-12" : "h-[4.5rem] w-28"}`}>
      <div className={`flex items-center gap-1 border-b-[1.5px] border-paper/85 ${small ? "h-2.5 px-1" : "h-4 px-1.5"}`}>
        <span className={`rounded-[2px] bg-paper/85 ${small ? "size-1" : "size-1.5"}`} />
        <span className={`rounded-full bg-paper/60 ${small ? "h-0.5 w-3" : "h-1 w-6"}`} />
      </div>
      <div className={`flex flex-1 flex-col justify-center ${small ? "gap-0.5 px-1" : "gap-1 px-2"}`}>
        <span className={`rounded-full bg-paper/60 ${small ? "h-0.5 w-6" : "h-1 w-14"}`} />
        <span className={`rounded-full bg-paper/40 ${small ? "h-0.5 w-4" : "h-1 w-10"}`} />
        <span className={`rounded-full bg-lime ${small ? "h-0.5 w-3" : "h-1 w-7"}`} />
      </div>
    </div>
  );
}

function Line({ className = "" }: { className?: string }) {
  return <span className={`h-[1.5px] bg-graphite-500 ${className}`} />;
}

function Arrow({ label, vertical = false }: { label: string; vertical?: boolean }) {
  return (
    <div className={vertical ? "flex items-center gap-2 py-2" : "flex flex-col items-center gap-2 px-1"}>
      <span className="text-xs font-medium whitespace-nowrap text-graphite-300">{label}</span>
      <span className={vertical ? "flex flex-col items-center" : "flex items-center"}>
        <span className={vertical ? "h-4 w-[1.5px] bg-graphite-500" : "h-[1.5px] w-10 bg-graphite-500 xl:w-14"} />
        <Icon name="chevronDown" className={vertical ? "-mt-2 size-4 text-graphite-500" : "-ml-2 size-4 -rotate-90 text-graphite-500"} strokeWidth={2.2} />
      </span>
    </div>
  );
}

function Caption({ children, live = false }: { children: string; live?: boolean }) {
  return (
    <span className="mt-2 flex items-center justify-center gap-1.5 text-xs font-medium text-graphite-300 lg:mt-3 lg:text-aux">
      {live && <span className="size-1.5 rounded-full bg-lime" />}{children}
    </span>
  );
}

export function MenuUpdateDemo() {
  const before = ["Cardápio", "Reservas"];
  return (
    <figure>
      {/* Desktop: placa → versão publicada → painel (edita, revisa e publica) → nova versão publicada. */}
      <div aria-hidden="true" className="hidden items-center justify-center gap-3 lg:flex xl:gap-4">
        <div className="flex flex-col items-center"><PlateOutline /><Caption>A mesma placa</Caption></div>
        <Arrow label="abre" />
        <div className="flex flex-col items-center"><MenuVersion buttons={before} /><Caption>Versão publicada</Caption></div>
        <Line className="w-6 xl:w-10" />
        <div className="flex flex-col items-center text-center">
          <PanelOutline />
          <span className="mt-3 text-aux font-semibold text-paper">No painel</span>
          <span className="mt-0.5 max-w-[9rem] text-xs text-graphite-300">você edita, revisa e publica</span>
        </div>
        <Arrow label="publica" />
        <div className="flex flex-col items-center"><MenuVersion buttons={before} added="Nosso site" /><Caption live>Nova versão publicada</Caption></div>
      </div>
      {/* Celular e tablet: placa no topo; as duas versões lado a lado; o painel explicado logo abaixo. */}
      <div aria-hidden="true" className="flex flex-col items-center lg:hidden">
        <PlateOutline />
        <Caption>A mesma placa</Caption>
        <Arrow label="abre" vertical />
        <div className="flex items-start justify-center gap-3 sm:gap-6">
          <div className="flex flex-col items-center"><MenuVersion buttons={before} /><Caption>Versão publicada</Caption></div>
          <div className="flex flex-col items-center"><MenuVersion buttons={before} added="Nosso site" /><Caption live>Nova versão publicada</Caption></div>
        </div>
        <div className="mt-4 flex items-center gap-2.5 rounded-xl border border-graphite-700 px-3 py-2.5">
          <PanelOutline small />
          <span className="text-xs text-graphite-300"><span className="font-semibold text-paper">No painel</span>, você edita, revisa e publica a nova versão.</span>
        </div>
      </div>
      <figcaption className="mx-auto mt-6 max-w-xl text-center text-xs text-graphite-300 lg:mt-10 lg:text-aux">
        <span className="sr-only">A placa abre a versão publicada do Menu Digital. No painel, você edita, revisa e publica uma nova versão com um botão a mais. </span>
        A mesma placa continua vinculada ao menu e passa a abrir a nova versão publicada. Exemplo ilustrativo com estabelecimento fictício.
      </figcaption>
    </figure>
  );
}

export function MenuFeatureList() {
  return (
    <ul className="grid border-t border-graphite-700 sm:grid-cols-2 lg:grid-cols-3">
      {features.map(feature => (
        <li key={feature.title} className="border-b border-graphite-700 py-3 sm:py-4 sm:pr-8 lg:py-6">
          <h3 className="font-display text-base font-semibold">{feature.title}</h3>
          <p className="mt-0.5 text-aux text-graphite-300 sm:mt-1">{feature.text}</p>
        </li>
      ))}
    </ul>
  );
}
