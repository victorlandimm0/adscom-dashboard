import { Tabs } from "@/components/ui/layout";

// Abas da area NFC (E6): Placas | Menus | Métricas | Loja. Sem novo item na navegacao principal.
// V12: contadores reais quando a lista os leu (ausentes quando não lidos).
export function NfcTabs({ active, plates, menus }: { active: "plates" | "menus" | "metrics" | "store"; plates?: number | null; menus?: number | null }) {
  return (
    <div className="mt-8">
      <Tabs fill label="Seções de NFC" items={[
        { href: "/app/nfc", label: "Placas", active: active === "plates", count: plates },
        { href: "/app/nfc/menus", label: "Menus", active: active === "menus", count: menus },
        // Ecossistema, Etapa 3: Métricas (contagens reais + acessos simulados) e Loja (em breve).
        { href: "/app/nfc/metricas", label: "Métricas", active: active === "metrics" },
        { href: "/app/nfc/loja", label: "Loja", active: active === "store" },
      ]} />
    </div>
  );
}
