import Link from "next/link";

// Abas da area NFC (E6): Placas | Menus. Sem novo item na navegacao principal.
export function NfcTabs({ active }: { active: "plates" | "menus" }) {
  const tabs = [{ key: "plates", href: "/app/nfc", label: "Placas" }, { key: "menus", href: "/app/nfc/menus", label: "Menus" }] as const;
  return (
    <nav aria-label="Seções de NFC" className="mt-6 border-b border-slate-200">
      <ul className="-mb-px flex gap-2">
        {tabs.map(tab => (
          <li key={tab.key}>
            <Link href={tab.href} prefetch={false} aria-current={active === tab.key ? "page" : undefined}
              className={`inline-flex min-h-11 items-center border-b-2 px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-teal-700 ${active === tab.key ? "border-teal-700 text-teal-900" : "border-transparent text-slate-600 hover:text-slate-900"}`}>
              {tab.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
