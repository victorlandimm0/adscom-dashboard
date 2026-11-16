import { Tabs } from "@/components/ui/layout";

// Abas da area NFC (E6): Placas | Menus. Sem novo item na navegacao principal.
export function NfcTabs({ active }: { active: "plates" | "menus" }) {
  return (
    <div className="mt-8">
      <Tabs label="Seções de NFC" items={[
        { href: "/app/nfc", label: "Placas", active: active === "plates" },
        { href: "/app/nfc/menus", label: "Menus", active: active === "menus" },
      ]} />
    </div>
  );
}
