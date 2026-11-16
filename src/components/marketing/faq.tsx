import { cx, focusRing } from "@/components/ui/cx";

// Perguntas frequentes (V6, Alternativa A): acordeão nativo (details/summary), sem JavaScript.
// name="faq" deixa uma resposta aberta por vez nos navegadores compatíveis; nos demais, várias podem ficar abertas.
// Ícone + / − fino, sem círculo; a única transição (traço vertical) é desligada com prefers-reduced-motion.

const faq = [
  { q: "Tem mensalidade?", a: "Não. A placa, o Menu Digital e o gerenciamento no painel não têm cobrança mensal." },
  { q: "Consigo trocar os links depois?", a: "Sim. Edite o menu no painel e publique; as placas que usam o menu passam a mostrar a nova versão." },
  { q: "O cliente precisa de aplicativo?", a: "Não. A página abre no navegador do celular, por aproximação (NFC) ou pela câmera (QR Code)." },
  { q: "Quem ativa a placa?", a: "A equipe ADSCOM. Antes da ativação, nada fica público." },
  { q: "E se um link deixar de ser seguro?", a: "A ADSCOM pode bloquear um destino por segurança; ele deixa de aparecer no menu a cada acesso." },
];

function PlusMinus() {
  return (
    <span aria-hidden="true" className="relative size-4 shrink-0 text-ink">
      <span className="absolute inset-x-0 top-1/2 h-[1.5px] -translate-y-1/2 rounded-full bg-current" />
      <span className="absolute inset-y-0 left-1/2 w-[1.5px] -translate-x-1/2 rounded-full bg-current transition-transform duration-150 ease-out-soft group-open:scale-y-0" />
    </span>
  );
}

export function FaqList() {
  return (
    <div className="border-t border-graphite-200">
      {faq.map((item, index) => (
        <details key={item.q} name="faq" className="group border-b border-graphite-200" open={index === 0 ? true : undefined}>
          <summary className={cx(focusRing, "flex min-h-16 cursor-pointer list-none items-center justify-between gap-6 rounded-md py-4 font-display text-[1.0625rem] leading-snug font-semibold text-ink sm:text-[1.1875rem] [&::-webkit-details-marker]:hidden")}>
            {item.q}
            <PlusMinus />
          </summary>
          <p className="max-w-[60ch] pr-10 pb-6 text-body text-graphite-600">{item.a}</p>
        </details>
      ))}
    </div>
  );
}
