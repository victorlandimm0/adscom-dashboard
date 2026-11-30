import { Tabs } from "@/components/ui/layout";

// Abas da area NFC (E6): Placas | Menus | Pix (08F.2) | Wi-Fi (08F.3). Sem novo item na navegacao principal.
export function NfcTabs({ active }: { active: "plates" | "menus" | "pix" | "wifi" }) {
  return (
    <div className="mt-8">
      <Tabs label="Seções de NFC" items={[
        { href: "/app/nfc", label: "Placas", active: active === "plates" },
        { href: "/app/nfc/menus", label: "Menus", active: active === "menus" },
        { href: "/app/nfc/pix", label: "Pix", active: active === "pix" },
        { href: "/app/nfc/wifi", label: "Wi-Fi", active: active === "wifi" },
      ]} />
    </div>
  );
}
