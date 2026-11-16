"use client";

import { useFormStatus } from "react-dom";
import { buttonClass } from "@/components/ui/button";

export function LocationSubmit({ children }: { children: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-busy={pending} className={buttonClass()}>
      {pending ? "Salvando…" : children}
    </button>
  );
}
