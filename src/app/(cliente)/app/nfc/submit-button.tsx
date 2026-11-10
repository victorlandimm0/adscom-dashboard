"use client";

import { useFormStatus } from "react-dom";

// Desabilita durante o envio para evitar cliques repetidos; mesmo um reenvio usa a
// mesma chave de idempotencia e nunca cria duas publicacoes.
export function NfcSubmit({ children, pendingLabel }: { children: string; pendingLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} aria-busy={pending}
      className="min-h-11 rounded-lg bg-teal-800 px-4 py-2 font-medium text-white hover:bg-teal-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:cursor-wait disabled:opacity-60">
      {pending ? pendingLabel : children}
    </button>
  );
}
