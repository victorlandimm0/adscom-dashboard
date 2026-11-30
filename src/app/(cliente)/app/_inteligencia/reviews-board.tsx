"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { buttonClass } from "@/components/ui/button";
import { StarRating } from "@/components/ui/charts";
import { cx, focusRing } from "@/components/ui/cx";
import { Icon } from "@/components/ui/icons";
import { DataTag } from "@/components/ui/simulation";
import { daysBetween, demoReplyText, type DemoReview, type Stars, type UnitId } from "@/lib/reviews/demo-data";
import { formatDate, formatInt, formatPercent, formatRating, formatRelative, plural } from "@/lib/reviews/format";
import {
  averageRating, defaultReviewFilter, filterReviews, periodLabels, periodRange, ratingDistribution, reviewFilterQuery, reviewsBetween, SEARCH_MAX, sortReviews,
  type PeriodKey, type ReviewFilter, type ReviewSort,
} from "@/lib/reviews/insights";

// Avaliações como caixa de entrada: ler, filtrar e responder. Um filtro por estrelas (botões), distribuição só leitura.
const PAGE = 8;
const allStars: Stars[] = [5, 4, 3, 2, 1];
const periodOptions: [ReviewFilter["period"], string][] = [["all", "Todo o período"], ...(Object.entries(periodLabels) as [PeriodKey, string][]).map(([key, label]) => [key, `Últimos ${label}`] as [PeriodKey, string])];
const sortOptions: [ReviewSort, string][] = [["recent", "Mais recentes"], ["lowest", "Notas mais baixas"], ["pending", "Sem resposta primeiro"]];
const sortLabel: Record<ReviewSort, string> = { recent: "mais recentes primeiro", lowest: "notas mais baixas primeiro", pending: "sem resposta primeiro" };
const chip = (active: boolean) => cx(focusRing, "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 font-body text-aux font-semibold transition-colors duration-150",
  active ? "border-ink bg-ink text-paper" : "border-graphite-300 bg-white text-ink hover:border-ink");

function syncUrl(filter: ReviewFilter) {
  const url = new URL(window.location.href);
  for (const key of ["periodo", "estrelas", "resposta", "unidade", "ordem", "busca"]) url.searchParams.delete(key);
  for (const [key, value] of Object.entries(reviewFilterQuery(filter))) url.searchParams.set(key, value);
  window.history.replaceState(window.history.state, "", url);
}

function Star({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={cx("size-[0.9375rem] shrink-0 overflow-visible", className)}>
      <path d="m12 2.8 2.8 5.7 6.3.9-4.6 4.4 1.1 6.2L12 17l-5.6 3 1.1-6.2-4.6-4.4 6.3-.9Z" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}

function Select<T extends string>({ label, value, options, onChange, className }: { label: string; value: T; options: [T, string][]; onChange: (value: T) => void; className?: string }) {
  const id = useId();
  return (
    <div className={cx("min-w-0", className)}>
      <label htmlFor={id} className="block font-body text-xs font-semibold text-graphite-600">{label}</label>
      <div className="relative mt-1.5">
        <select id={id} value={value} onChange={event => onChange(event.target.value as T)}
          className={cx(focusRing, "min-h-11 w-full appearance-none rounded-field border border-graphite-300 bg-white py-2 pr-9 pl-3 font-body text-aux font-semibold text-ink transition-colors duration-150 hover:border-ink")}>
          {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select>
        <Icon name="chevronDown" className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-graphite-500" />
      </div>
    </div>
  );
}

// Período, unidade e ordem (esta só no celular; no desktop fica na barra). <dialog> nativo: Esc e foco gerenciados pelo navegador.
function FiltersDialog({ filter, units, onChange, activeCount }: {
  filter: ReviewFilter; units: { id: UnitId; name: string }[]; onChange: (patch: Partial<ReviewFilter>) => void; activeCount: number;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  return (
    <>
      <button ref={trigger} type="button" onClick={() => ref.current?.showModal()} aria-haspopup="dialog" className={chip(activeCount > 0)}>
        <Icon name="settings" className="size-4" />Filtros{activeCount > 0 && <span className="tabular-nums">({activeCount})</span>}
      </button>
      <dialog ref={ref} aria-labelledby={titleId} onClose={() => trigger.current?.focus()} onClick={event => { if (event.target === ref.current) ref.current?.close(); }}
        className="m-0 mt-auto w-full max-w-none rounded-t-panel bg-white p-0 text-ink shadow-overlay backdrop:bg-ink/40 sm:m-auto sm:max-w-md sm:rounded-panel">
        <div className="p-6 [overscroll-behavior:contain]">
          <div className="flex items-center justify-between gap-4">
            <h2 id={titleId} className="font-display text-h3 font-semibold">Filtros</h2>
            <button type="button" onClick={() => ref.current?.close()} aria-label="Fechar filtros" className={cx(focusRing, "flex size-11 items-center justify-center rounded-full hover:bg-graphite-100")}>
              <Icon name="close" className="size-5" />
            </button>
          </div>
          <div className="mt-5 grid gap-4">
            <Select label="Período" value={filter.period} options={periodOptions} onChange={period => onChange({ period })} />
            <Select label="Unidade" value={filter.unit} options={[["all", "Todas as unidades"], ...units.map(unit => [unit.id, unit.name] as [UnitId, string])]} onChange={unit => onChange({ unit })} />
            <Select className="md:hidden" label="Ordem" value={filter.sort ?? "recent"} options={sortOptions} onChange={sort => onChange({ sort })} />
          </div>
          <div className="mt-6 flex flex-wrap justify-between gap-3">
            <button type="button" onClick={() => onChange({ period: "all", unit: "all", sort: "recent" })} className={buttonClass({ variant: "ghost" })}>Limpar estes filtros</button>
            <button type="button" onClick={() => ref.current?.close()} className={buttonClass()}>Ver avaliações</button>
          </div>
        </div>
      </dialog>
    </>
  );
}

// Tons da marca para as iniciais: todos escuros com texto claro (coesos), variando só para separar pessoas vizinhas.
const avatarTones = ["bg-ink text-paper", "bg-cobalt-500 text-white", "bg-cobalt-700 text-white", "bg-graphite-700 text-paper"];
const toneOf = (name: string) => avatarTones[[...name].reduce((sum, char) => sum + char.charCodeAt(0), 0) % avatarTones.length];

function ReplyComposer({ author, initial = "", onClose }: { author: string; initial?: string; onClose: () => void }) {
  const id = useId();
  const [text, setText] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <div className="mt-4 rounded-card border border-graphite-200 bg-paper p-4 motion-safe:animate-rise sm:ml-[3.75rem]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="font-body text-aux font-semibold text-ink">{initial ? "Editar sua resposta" : `Sua resposta para ${author}`}</label>
        <DataTag kind="concept" />
      </div>
      <textarea ref={ref} id={id} value={text} onChange={event => setText(event.target.value.slice(0, 4096))} rows={3}
        placeholder="Agradeça e, se houve um problema, diga o que foi feito…"
        className={cx(focusRing, "mt-2 w-full resize-y rounded-field border border-graphite-300 bg-white px-3 py-2.5 font-body text-aux text-ink placeholder:text-graphite-600")} />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[52ch] font-body text-xs text-graphite-600">A resposta fica pública no Google. Publicar por aqui depende da conexão com o Perfil da Empresa.</p>
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className={buttonClass({ variant: "ghost" })}>Cancelar</button>
          <button type="button" disabled className={buttonClass({ size: "sm", className: "min-h-11" })} title="Conceito: ainda não publica no Google.">Publicar resposta</button>
        </div>
      </div>
    </div>
  );
}

function replyTiming(review: DemoReview) {
  const days = daysBetween(review.date, review.replyDate as string);
  return days === 0 ? "Respondida no mesmo dia" : `Respondida em ${plural(days, "dia", "dias")}`;
}

function ReviewItem({ review, unitName, referenceDate, autoCompose = false }: { review: DemoReview; unitName: string; referenceDate: string; autoCompose?: boolean }) {
  const [composing, setComposing] = useState(autoCompose);
  const itemRef = useRef<HTMLLIElement>(null);
  useEffect(() => { if (autoCompose) itemRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); }, [autoCompose]);
  const [expanded, setExpanded] = useState(false);
  const initials = review.author.split(/\s+/).map(part => part[0]).join("").slice(0, 2).toUpperCase();
  const reply = demoReplyText(review);
  const waiting = daysBetween(review.date, referenceDate);
  const pending = review.replyDate === null;
  const urgent = pending && review.rating <= 2;
  const firstName = review.author.split(" ")[0];
  return (
    <li ref={itemRef} className={cx("scroll-mt-40 rounded-card border bg-white p-4 transition-[box-shadow,border-color,transform] duration-200 ease-out-soft hover:-translate-y-px hover:shadow-card sm:p-6",
      urgent ? "border-danger-200" : "border-graphite-200 hover:border-graphite-300")}>
      <article>
        <header className="flex items-start gap-3.5 sm:gap-4">
          <span aria-hidden="true" className={cx("flex size-10 shrink-0 items-center justify-center rounded-full font-display text-xs font-bold tracking-tight sm:size-11 sm:text-sm", toneOf(review.author))}>{initials}</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <h3 className="font-display text-[1.0625rem] leading-snug font-semibold text-ink">{review.author}</h3>
              <time dateTime={review.date} title={formatDate(review.date)} className="font-body text-xs text-graphite-600">{formatRelative(review.date, referenceDate)}</time>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
              <StarRating value={review.rating} tone="gold" className="text-[1.0625rem]" /><span className="sr-only">{review.rating} de 5 estrelas.</span>
              <span className="inline-flex items-center gap-1 rounded-full bg-graphite-50 px-2 py-0.5 font-body text-xs text-graphite-700">
                <Icon name="presence" className="size-3.5 text-graphite-500" />{unitName}
              </span>
            </div>
          </div>
        </header>

        {review.text
          ? <p className="mt-3.5 max-w-[68ch] font-body text-body leading-relaxed text-graphite-900 sm:ml-[3.75rem]">{review.text}</p>
          : <p className="mt-3.5 font-body text-aux text-graphite-600 sm:ml-[3.75rem]">Só a nota, sem comentário.</p>}

        {reply && review.replyDate && !composing && (
          <div className="mt-4 max-w-[68ch] rounded-field border-l-2 border-cobalt-500 bg-paper px-4 py-3 sm:ml-[3.75rem]">
            <p className="flex flex-wrap items-center gap-x-2 font-body text-xs text-graphite-600">
              <span className="font-semibold text-ink">Sua resposta</span>
              <time dateTime={review.replyDate} title={formatDate(review.replyDate)}>{formatRelative(review.replyDate, referenceDate)}</time>
            </p>
            <p className={cx("mt-1 font-body text-aux text-graphite-700", !expanded && reply.length > 70 && "sm:line-clamp-1")}>{reply}</p>
            {reply.length > 70 && (
              <button type="button" onClick={() => setExpanded(value => !value)} aria-expanded={expanded}
                className={cx(focusRing, "-ml-1 hidden min-h-9 rounded-md px-1 font-body text-xs font-semibold text-cobalt-500 hover:text-cobalt-700 sm:inline-flex sm:items-center")}>
                {expanded ? "Recolher" : "Ver resposta inteira"}
              </button>
            )}
          </div>
        )}

        {composing && <ReplyComposer author={firstName} initial={pending ? "" : reply ?? ""} onClose={() => setComposing(false)} />}

        {!composing && (
          <footer className="mt-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-graphite-100 pt-3 sm:ml-[3.75rem] sm:mt-5 sm:pt-4">
            {pending ? (
              <p className={cx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-body text-xs font-semibold",
                urgent ? "bg-danger-50 text-danger-700" : waiting >= 2 ? "bg-warning-50 text-warning-700" : "bg-graphite-100 text-graphite-700")}>
                <span aria-hidden="true" className={cx("size-1.5 rounded-full", urgent ? "bg-danger-700" : waiting >= 2 ? "bg-warning-700" : "bg-graphite-500")} />
                {waiting >= 2 ? `Sem resposta há ${plural(waiting, "dia", "dias")}` : "Aguardando resposta"}
              </p>
            ) : (
              <p className="inline-flex items-center gap-1.5 font-body text-xs font-semibold text-success-700">
                <Icon name="check" className="size-4" />{replyTiming(review)}
              </p>
            )}
            <button type="button" onClick={() => setComposing(true)}
              className={pending
                ? buttonClass({ variant: urgent ? "primary" : "secondary", size: "sm", className: "min-h-11" })
                : cx(focusRing, "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 font-body text-aux font-semibold text-graphite-700 transition-colors duration-150 hover:bg-graphite-100 hover:text-ink")}>
              <Icon name="message" className="size-4" />{pending ? `Responder ${firstName}` : "Editar resposta"}
            </button>
          </footer>
        )}
      </article>
    </li>
  );
}

export function ReviewsBoard({ reviews, units, referenceDate, initialFilter }: {
  reviews: DemoReview[]; units: { id: UnitId; name: string }[]; referenceDate: string; initialFilter: ReviewFilter;
}) {
  const [filter, setFilter] = useState<ReviewFilter>({ ...defaultReviewFilter, ...initialFilter });
  const [visible, setVisible] = useState(PAGE);
  const [openId, setOpenId] = useState<string | null>(null);
  const searchId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const update = (patch: Partial<ReviewFilter>) => {
    const next = { ...filter, ...patch };
    setFilter(next);
    setVisible(PAGE);
    syncUrl(next);
  };
  const toggleStar = (stars: Stars) => {
    const next = filter.stars.includes(stars) ? filter.stars.filter(value => value !== stars) : [...filter.stars, stars].sort((a, b) => b - a);
    update({ stars: next.length === 5 ? [] : next });
  };
  // Contagens dos botões: respeitam período, unidade, resposta e busca (só não aplicam o próprio filtro de estrelas).
  const scoped = useMemo(() => filterReviews(reviews, { ...filter, stars: [] }, referenceDate), [reviews, filter, referenceDate]);
  const results = useMemo(() => sortReviews(filterReviews(reviews, filter, referenceDate), filter.sort), [reviews, filter, referenceDate]);
  const distribution = ratingDistribution(reviews);
  const average = averageRating(reviews) ?? 0;
  const pendingList = reviews.filter(review => review.replyDate === null);
  const negativePending = pendingList.filter(review => review.rating <= 2);
  const oldestNegative = negativePending.length ? Math.max(...negativePending.map(review => daysBetween(review.date, referenceDate))) : null;
  const unitName = (id: UnitId) => units.find(unit => unit.id === id)?.name ?? id;
  const isDefault = JSON.stringify(reviewFilterQuery(filter)) === "{}";
  const extraFilters = (filter.period !== "all" ? 1 : 0) + (filter.unit !== "all" ? 1 : 0);
  const scopedPending = scoped.filter(review => review.replyDate === null).length;
  const showPending = () => {
    update({ ...defaultReviewFilter, reply: "pending", sort: "pending" });
    listRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  // "Responder" na faixa: mostra as pendentes (mesmo filtro do botão acima) e abre o editor daquela avaliação.
  const openReview = (id: string) => { update({ ...defaultReviewFilter, reply: "pending", sort: "pending" }); setOpenId(id); };
  const last30 = reviewsBetween(reviews, periodRange(referenceDate, "30d").current).length;
  const urgentFirst = sortReviews(pendingList, "pending").sort((a, b) => Number(b.rating <= 2) - Number(a.rating <= 2)).slice(0, 6);
  const shareOf = (from: number, to: number) => distribution.filter(row => row.stars >= from && row.stars <= to).reduce((sum, row) => sum + row.share, 0);
  const stackTones: Record<number, string> = { 5: "bg-ink", 4: "bg-graphite-700", 3: "bg-graphite-500", 2: "bg-warning-700", 1: "bg-danger-700" };

  return (
    <div className="grid gap-6 [&>*]:min-w-0">
      <section aria-labelledby="resumo-avaliacoes" className="grid gap-5 md:grid-cols-[auto_minmax(0,26rem)] md:items-end md:justify-between md:gap-14">
        <h2 id="resumo-avaliacoes" className="sr-only">Resumo das avaliações</h2>
        <div>
          <p className="font-body text-xs font-semibold text-graphite-600">Nota exibida pelo Google</p>
          <div className="mt-1.5 flex items-end gap-4">
            <p className="font-display text-[4.25rem] leading-[0.82] font-bold tracking-[-0.055em] text-ink tabular-nums sm:text-[5.5rem]">{formatRating(average)}</p>
            <div className="pb-1">
              <StarRating value={Math.round(average * 10) / 10} tone="gold" className="text-[1.375rem]" />
              <p className="mt-1.5 font-body text-aux text-graphite-600">
                <span className="font-semibold text-ink tabular-nums">{formatInt(reviews.length)}</span> avaliações{last30 > 0 && <>, <span className="font-semibold text-success-700 tabular-nums">+{formatInt(last30)}</span> em 30 dias</>}
              </p>
            </div>
          </div>
        </div>
        <figure className="md:hidden">
          <div role="img" aria-label={distribution.map(row => `${row.stars} estrelas: ${formatPercent(row.share)}`).join(", ")} className="flex h-2 gap-0.5 overflow-hidden rounded-full">
            {distribution.map(row => row.count > 0 && <span key={row.stars} className={cx("h-full first:rounded-l-full last:rounded-r-full", stackTones[row.stars])} style={{ flexGrow: row.share }} />)}
          </div>
          <figcaption className="mt-2 flex justify-between font-body text-xs text-graphite-600 tabular-nums">
            <span><span className="font-semibold text-ink">5★</span> {formatPercent(shareOf(5, 5))}</span>
            <span><span className="font-semibold text-ink">4★</span> {formatPercent(shareOf(4, 4))}</span>
            <span><span className="font-semibold text-ink">1 a 3★</span> {formatPercent(shareOf(1, 3))}</span>
          </figcaption>
        </figure>
        <dl className="hidden gap-1.5 md:grid" aria-label="Distribuição por estrelas">
          {distribution.map(row => (
            <div key={row.stars} className="grid grid-cols-[2rem_1fr_5.5rem] items-center gap-3">
              <dt className="flex items-center gap-1 font-body text-aux font-semibold text-ink tabular-nums">{row.stars}<Star className="fill-star stroke-star-edge" /><span className="sr-only">{row.stars === 1 ? " estrela" : " estrelas"}</span></dt>
              <dd aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-graphite-200/70">
                <span className="block h-full origin-left rounded-full bg-ink motion-safe:animate-grow-x" style={{ width: `${row.share * 100}%` }} />
              </dd>
              <dd className="text-right font-body text-xs text-graphite-600 tabular-nums"><span className="text-aux font-semibold text-ink">{formatInt(row.count)}</span> ({formatPercent(row.share)})</dd>
            </div>
          ))}
        </dl>
      </section>

      {pendingList.length > 0 ? (
        <section aria-labelledby="pendentes-titulo">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="pendentes-titulo" className="font-display text-h3 font-semibold text-ink">
              Precisam de você <span className="ml-1 font-body text-aux font-semibold text-graphite-600 tabular-nums">{formatInt(pendingList.length)}</span>
            </h2>
            <button type="button" onClick={showPending} className={buttonClass({ variant: "ghost" })}>Ver todas</button>
          </div>
          <p className="mt-0.5 font-body text-aux text-graphite-600">
            {oldestNegative !== null ? `${plural(negativePending.length, "negativa espera", "negativas esperam")} há até ${plural(oldestNegative, "dia", "dias")}. Comece por ${negativePending.length === 1 ? "ela" : "elas"}.` : "Nenhuma negativa. Um agradecimento curto já basta."}
          </p>
          <ul className="-mx-4 mt-3 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 [contain:paint] [scrollbar-width:none] sm:-mx-6 sm:px-6 lg:mx-0 lg:grid lg:grid-cols-3 lg:overflow-visible lg:px-0 lg:pb-0 lg:[&>li:nth-child(n+4)]:hidden">
            {urgentFirst.map(review => {
              const urgent = review.rating <= 2;
              const waiting = daysBetween(review.date, referenceDate);
              const first = review.author.split(" ")[0];
              return (
                <li key={review.id} className={cx("flex w-[17.5rem] shrink-0 snap-start flex-col rounded-card border bg-white p-4 lg:w-auto", urgent ? "border-danger-200" : "border-graphite-200")}>
                  <div className="flex items-center justify-between gap-2">
                    <StarRating value={review.rating} tone="gold" className="text-[0.9375rem]" /><span className="sr-only">{review.rating} de 5 estrelas.</span>
                    <span className={cx("font-body text-xs font-semibold", urgent ? "text-danger-700" : waiting >= 2 ? "text-warning-700" : "text-graphite-600")}>
                      {waiting === 0 ? "hoje" : `há ${plural(waiting, "dia", "dias")}`}
                    </span>
                  </div>
                  <p className="mt-2 font-body text-xs text-graphite-600">{review.author}, {unitName(review.unitId)}</p>
                  <p className={cx("mt-2 mb-4 line-clamp-3 font-body text-aux leading-relaxed", review.text ? "text-graphite-900" : "text-graphite-600")}>
                    {review.text ? `“${review.text}”` : "Só a nota. Um obrigado já basta."}
                  </p>
                  <button type="button" onClick={() => openReview(review.id)}
                    className={buttonClass({ variant: urgent ? "primary" : "secondary", size: "sm", className: "mt-auto min-h-11 w-full" })}>
                    {review.rating >= 4 && !review.text ? `Agradecer ${first}` : `Responder ${first}`}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : (
        <p className="flex items-center gap-2 font-body text-aux font-semibold text-success-700"><Icon name="check" className="size-4" />Todas as avaliações têm resposta.</p>
      )}

      <div ref={listRef} className="scroll-mt-32 xl:scroll-mt-20">
        <div className="z-20 -mx-4 bg-paper/95 px-4 py-3 backdrop-blur-sm sm:-mx-6 sm:px-6 md:sticky md:top-[113px] lg:-mx-8 lg:px-8 xl:top-16">
          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <div role="group" aria-label="Filtrar por estrelas" className="-mx-4 flex min-w-0 gap-2 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:flex-1 md:px-0">
              <button type="button" aria-pressed={filter.stars.length === 0} onClick={() => update({ stars: [] })} className={chip(filter.stars.length === 0)}>
                Todas <span className={cx("tabular-nums", filter.stars.length === 0 ? "text-graphite-300" : "text-graphite-600")}>{formatInt(scoped.length)}</span>
              </button>
              {allStars.map(stars => {
                const active = filter.stars.includes(stars);
                const count = scoped.filter(review => review.rating === stars).length;
                return (
                  <button key={stars} type="button" aria-pressed={active} onClick={() => toggleStar(stars)} className={chip(active)}
                    aria-label={`${stars} ${stars === 1 ? "estrela" : "estrelas"}: ${count}`}>
                    {stars}<Star className={active ? "fill-star-bright" : "fill-star stroke-star-edge"} />
                    <span className={cx("tabular-nums", active ? "text-graphite-300" : "text-graphite-600")}>{formatInt(count)}</span>
                  </button>
                );
              })}
              <span aria-hidden="true" className="mx-1 w-px shrink-0 self-stretch bg-graphite-200" />
              <button type="button" aria-pressed={filter.reply === "pending"} onClick={() => update({ reply: filter.reply === "pending" ? "all" : "pending" })} className={chip(filter.reply === "pending")}>
                Sem resposta <span className={cx("tabular-nums", filter.reply === "pending" ? "text-graphite-300" : "text-graphite-600")}>{formatInt(scopedPending)}</span>
              </button>
            </div>
            <div className="flex min-w-0 items-center gap-2 md:shrink-0">
              <div className="relative min-w-0 flex-1 md:w-40 md:flex-none xl:w-48">
                <label htmlFor={searchId} className="sr-only">Buscar nas avaliações</label>
                <Icon name="search" className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-graphite-500" />
                <input id={searchId} type="search" value={filter.search ?? ""} maxLength={SEARCH_MAX} autoComplete="off" spellCheck={false}
                  placeholder="Buscar: demora, brunch…" onChange={event => update({ search: event.target.value })}
                  className={cx(focusRing, "min-h-11 w-full rounded-full border border-graphite-300 bg-white py-2 pr-4 pl-10 font-body text-aux text-ink placeholder:text-graphite-600 hover:border-ink")} />
              </div>
              <label className="sr-only" htmlFor={`${searchId}-ordem`}>Ordem</label>
              <div className="relative hidden md:block">
                <select id={`${searchId}-ordem`} value={filter.sort ?? "recent"} onChange={event => update({ sort: event.target.value as ReviewSort })}
                  className={cx(focusRing, "min-h-11 appearance-none rounded-full border border-graphite-300 bg-white py-2 pr-9 pl-3.5 font-body text-aux font-semibold text-ink hover:border-ink")}>
                  {sortOptions.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
                </select>
                <Icon name="chevronDown" className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-graphite-500" />
              </div>
              <FiltersDialog filter={filter} units={units} onChange={update} activeCount={extraFilters} />
            </div>
          </div>
        </div>

        <div className="mt-3 flex min-h-11 flex-wrap items-center justify-between gap-3">
          <p aria-live="polite" className="font-body text-aux text-graphite-700">
            <span className="font-semibold text-ink">{plural(results.length, "avaliação", "avaliações")}</span>, {sortLabel[filter.sort ?? "recent"]}
          </p>
          {!isDefault && <button type="button" onClick={() => update(defaultReviewFilter)} className={buttonClass({ variant: "ghost" })}>Limpar filtros</button>}
        </div>

        {results.length === 0 ? (
          <div className="mt-2 rounded-panel border border-dashed border-graphite-300 px-6 py-14 text-center">
            <p className="font-display text-h3 font-semibold text-ink">Nenhuma avaliação com esses filtros</p>
            <p className="mt-2 font-body text-aux text-graphite-600">{filter.search ? `Nada encontrado para “${filter.search}”. ` : ""}Amplie o período ou escolha outras estrelas.</p>
            <button type="button" onClick={() => update(defaultReviewFilter)} className={buttonClass({ variant: "secondary", className: "mt-5" })}>Limpar filtros</button>
          </div>
        ) : (
          <ul className="mt-2 grid gap-3">
            {results.slice(0, visible).map(review => (
              <ReviewItem key={openId === review.id ? `${review.id}-aberta` : review.id} review={review} unitName={unitName(review.unitId)} referenceDate={referenceDate} autoCompose={openId === review.id} />
            ))}
          </ul>
        )}
        {results.length > visible && (
          <div className="mt-6 flex justify-center">
            <button type="button" onClick={() => setVisible(count => count + PAGE * 2)} className={buttonClass({ variant: "secondary" })}>
              Ver mais {plural(Math.min(PAGE * 2, results.length - visible), "avaliação", "avaliações")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
