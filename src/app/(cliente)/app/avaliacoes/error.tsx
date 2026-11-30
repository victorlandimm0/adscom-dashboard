"use client";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";
import { ErrorState } from "../_inteligencia/states";

// Falha inesperada ao montar a página: mesma mensagem do estado de erro, com nova tentativa sem recarregar tudo.
export default function ReviewsError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <section aria-label="Avaliações">
      <ErrorState path="/app/avaliacoes" retry={<Button onClick={reset}><Icon name="refresh" className="size-4" />Tentar novamente</Button>} />
    </section>
  );
}
