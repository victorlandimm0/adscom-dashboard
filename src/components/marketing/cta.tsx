import { cx, focusRing } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icons";

// CTA comercial "Quero minha placa NFC" (homologado na V8): pílula preta com preenchimento azul que
// desliza no hover e seta diagonal. Compartilhado pela navbar, pelo menu mobile e pelo Hero (V9).
// Enquanto o WhatsApp não estiver configurado, leva à chamada final.
// Movimento só com transform; a regra global de prefers-reduced-motion zera as transições.

export const ctaHref = "#contato";

const sizes = {
  // Navbar e menu mobile (V8).
  md: "min-h-11 gap-2 px-4 text-aux sm:px-5",
  // Hero: mesmas medidas do botão grande (buttonClass size "lg").
  lg: "min-h-13 gap-2 px-7 text-body",
};

export function QueroMinhaPlaca({ size = "md", className, onClick }: { size?: keyof typeof sizes; className?: string; onClick?: () => void }) {
  return (
    <a href={ctaHref} onClick={onClick}
      className={cx(focusRing, "group relative isolate inline-flex items-center overflow-hidden rounded-full bg-ink font-semibold whitespace-nowrap text-paper transition-transform duration-150 ease-out-soft active:scale-[0.98]", sizes[size], className)}>
      <span aria-hidden="true" className="absolute inset-0 -z-10 origin-left scale-x-0 rounded-full bg-cobalt-500 transition-transform duration-300 ease-out-soft group-hover:scale-x-100" />
      Quero minha placa NFC
      <Icon name="arrowUpRight" className="size-4 transition-transform duration-200 ease-out-soft group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
    </a>
  );
}
