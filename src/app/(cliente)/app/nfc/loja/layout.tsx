import type { ReactNode } from "react";
import { PageHeader } from "@/components/ui/layout";
import { NfcTabs } from "../tabs";
import { MobileSummaryBar, StoreNav } from "./parts";

// Loja ADSCOM NFC: PROTÓTIPO VISUAL navegável (autorizado em 27/11/2026). Política comercial real (preços, faixas,
// limite de 20); estoque, frete e pedidos simulados; seleção e pedidos de demonstração só no navegador.
// Cada página valida a sessão/empresa com getOrganizationContext; este layout não é barreira de autorização.
export default function StoreLayout({ children }: { children: ReactNode }) {
  return (
    <section aria-labelledby="page-title" className="pb-24 md:pb-0">
      <PageHeader title="NFC" description="Placas NFC e Menus Digitais da empresa." />
      <div className="-mt-10"><NfcTabs active="store" /></div>
      <StoreNav />
      <p role="note" className="mt-4 flex flex-wrap items-center gap-2 font-body text-xs text-graphite-600">
        <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-cobalt-100 bg-cobalt-50 px-2.5 font-semibold text-cobalt-700"><span aria-hidden="true" className="size-1.5 rounded-full bg-cobalt-500" />Protótipo</span>
        Preços e faixas seguem a política comercial. Estoque, frete e pedidos são simulados; nada é cobrado nem gravado.
      </p>
      <div className="mt-8">{children}</div>
      <MobileSummaryBar />
    </section>
  );
}
