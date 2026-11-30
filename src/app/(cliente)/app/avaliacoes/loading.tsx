import { LoadingState } from "../_inteligencia/states";

// Enquanto a página carrega no servidor (troca de área ou de período).
export default function ReviewsLoading() {
  return (
    <section aria-label="Avaliações">
      <div className="mb-10 h-12 w-56 rounded-full bg-graphite-100 motion-safe:animate-pulse" />
      <LoadingState />
    </section>
  );
}
