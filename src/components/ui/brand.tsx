import Image from "next/image";
import logo from "@/assets/brand/adscom-logo.webp";
import { cx } from "./cx";

// Logo oficial ADSCOM (rede neural azul cobalto, fornecida pela ADSCOM em 01/12/2026).
// Versão com fundo transparente (a marca sozinha), em resolução nativa (~1000 px), sem margem interna,
// para ficar nítida em telas de alta densidade e alinhada ao texto. quality=100 evita recompressão.
export function LogoMark({ size = 36, className }: { size?: number; className?: string }) {
  return (
    <Image src={logo} alt="" width={size} height={size} quality={100} priority
      className={cx("block shrink-0", className)} />
  );
}

// Ícone + nome. O nome é texto real (legível por leitores de tela); a imagem é decorativa.
export function Logo({ tone = "dark", size = 36 }: { tone?: "dark" | "light"; size?: number }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <LogoMark size={size} />
      <span className={cx("font-display text-lg font-extrabold tracking-[-0.02em]", tone === "light" ? "text-paper" : "text-ink")}>ADSCOM</span>
    </span>
  );
}

// Grafismo auxiliar: três degraus (ENTRAR, ESTRUTURAR, CRESCER). Só em faixas de destaque, uma vez por tela.
export function Steps({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 300 240" aria-hidden="true" focusable="false" className={className}>
      <rect x="0" y="140" width="72" height="100" rx="36" fill="currentColor" fillOpacity="0.3" />
      <rect x="114" y="70" width="72" height="170" rx="36" fill="currentColor" fillOpacity="0.55" />
      <rect x="228" y="0" width="72" height="240" rx="36" fill="currentColor" />
      <circle cx="264" cy="36" r="12" className="fill-lime" />
    </svg>
  );
}
