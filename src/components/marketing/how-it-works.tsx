import { cx } from "@/components/ui/cx";

// Seção "Como funciona" (V3, Alternativa 1): trilho com as quatro etapas e quem faz cada uma.
// Desktop (lg+): trilho horizontal de largura total. Tablet (md): 2×2 numerado, sem trilho. Celular: trilho vertical.
// A ordem é semântica (<ol>); números e trilho são decorativos (aria-hidden).

const steps = [
  { actor: "ADSCOM", title: "A ADSCOM prepara e ativa sua placa", text: "Cada placa tem um código próprio e fica vinculada à sua empresa." },
  { actor: "Você", title: "Você monta o menu no painel", text: "Nome, descrição, tema e botões, salvos em um rascunho privado." },
  { actor: "Você", title: "Revisa e publica", text: "Pré-visualize como o cliente verá e confirme quais placas recebem a nova versão." },
  { actor: "Seu cliente", title: "O cliente toca e encontra tudo", text: "A página abre no navegador do celular, sem aplicativo." },
];

export function HowItWorksRail() {
  return (
    <ol className="md:grid md:grid-cols-2 md:gap-x-10 md:gap-y-12 lg:grid-cols-4 lg:gap-0">
      {steps.map((step, index) => {
        const last = index === steps.length - 1;
        return (
          <li key={step.title} className="relative flex gap-5 pb-8 last:pb-0 md:pb-0 lg:flex-col lg:gap-0 lg:pr-8">
            {!last && (
              <span aria-hidden="true"
                className="absolute top-11 bottom-0 left-[1.3125rem] w-px bg-graphite-300 md:hidden lg:block lg:top-[1.3125rem] lg:right-0 lg:bottom-auto lg:left-11 lg:h-px lg:w-auto" />
            )}
            <span aria-hidden="true" className={cx("relative flex size-11 shrink-0 items-center justify-center rounded-full font-display text-aux font-bold",
              last ? "bg-ink text-lime" : "border border-graphite-300 bg-paper text-ink")}>{index + 1}</span>
            <div className="pt-1.5 lg:pt-0 lg:mt-6">
              <p className="text-aux font-semibold text-cobalt-500">{step.actor}</p>
              <h3 className="mt-1 font-display text-[1.125rem] leading-snug font-semibold">{step.title}</h3>
              <p className="mt-1.5 max-w-[30ch] text-body text-graphite-600">{step.text}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
