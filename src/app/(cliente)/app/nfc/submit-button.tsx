"use client";

import { useFormStatus } from "react-dom";
import { buttonClass } from "@/components/ui/button";

// Desabilita durante o envio para evitar cliques repetidos; mesmo um reenvio usa a
// mesma chave de idempotencia e nunca cria duas publicacoes.
export function NfcSubmit({ children, pendingLabel }: { children: string; pendingLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-busy={pending} className={buttonClass()}>
      {pending ? pendingLabel : children}
    </button>
  );
}
