import { Tabs } from "@/components/ui/layout";

export type NfcTabId = "plates" | "menus" | "pix" | "wifi" | "metrics" | "store";

// Abas da area NFC: Placas | Menus | Pix (08F.2) | Wi-Fi (08F.3) | Métricas | Loja (ecossistema, Etapas 3 e 4).
// Sem novo item na navegacao principal. Contadores reais quando a lista os leu (ausentes quando não lidos).
// Seis abas: em telas estreitas a lista rola na horizontal (Tabs scrollable).
export function NfcTabs({ active, plates, menus }: { active: NfcTabId; plates?: number | null; menus?: number | null }) {
  return (
    <div className="mt-8">
      <Tabs scrollable label="Seções de NFC" items={[
        { href: "/app/nfc", label: "Placas", active: active === "plates", count: plates },
        { href: "/app/nfc/menus", label: "Menus", active: active === "menus", count: menus },
        { href: "/app/nfc/pix", label: "Pix", active: active === "pix" },
        { href: "/app/nfc/wifi", label: "Wi-Fi", active: active === "wifi" },
        // Métricas: contagens reais mais acessos e cliques simulados; Loja: protótipo navegável, nada é cobrado.
        { href: "/app/nfc/metricas", label: "Métricas", active: active === "metrics" },
        { href: "/app/nfc/loja", label: "Loja", active: active === "store" },
      ]} />
    </div>
  );
}
