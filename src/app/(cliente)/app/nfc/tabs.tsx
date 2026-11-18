import { Tabs } from "@/components/ui/layout";

// Abas da area NFC (E6): Placas | Menus. Sem novo item na navegacao principal.
// V12: contadores reais quando a lista os leu (ausentes quando não lidos).
export function NfcTabs({ active, plates, menus }: { active: "plates" | "menus"; plates?: number | null; menus?: number | null }) {
  return (
    <div className="mt-8">
      <Tabs label="Seções de NFC" items={[
        { href: "/app/nfc", label: "Placas", active: active === "plates", count: plates },
        { href: "/app/nfc/menus", label: "Menus", active: active === "menus", count: menus },
      ]} />
    </div>
  );
}
