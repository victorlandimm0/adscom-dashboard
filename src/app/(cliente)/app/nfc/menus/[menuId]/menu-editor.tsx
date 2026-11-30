"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import type { EditorButtonInput, EditorInput, FieldError, SaveState } from "@/lib/nfc/menu-editor";
import { editorBadges, errorSummaryId, fieldCounter, fieldId, firstErrorTarget, isInternalNavigation } from "@/lib/nfc/menu-editor-ui";
import { menuTextLimits } from "@/lib/nfc/menu-text";
import { saveMenuDraftAction } from "../actions";
import { NfcTabs } from "../../tabs";
import { buttonClass, fillActionClass, FillLayer } from "@/components/ui/button";
import { cx, focusRing } from "@/components/ui/cx";
import { fieldClass, labelClass } from "@/components/ui/field";
import { Icon, type IconName } from "@/components/ui/icons";
import { PageHeader } from "@/components/ui/layout";
import { noticeClass } from "@/components/ui/status";
import { cardClass } from "@/components/ui/surface";

// Editor do rascunho (08D.1; apresentação V12 inc. 3.1, folha única D2 homologada). Estado local; "Salvar rascunho"
// envia o conteúdo inteiro (JSON em "content") com a revisão-base. Em conflito ou erro, o texto digitado permanece
// (inclusive sem JavaScript, via estado da action). A prévia mostra SOMENTE o rascunho salvo (a prévia ao vivo é o 3.2).
const maxButtons = 10;
const formId = "menu-editor-form";
const typeOptions: { value: string; label: string; icon: IconName }[] = [
  { value: "WEBSITE", label: "Site / Link", icon: "globe" },
  { value: "SCHEDULING", label: "Agendamento", icon: "calendar" },
  { value: "FOOD_MENU", label: "Cardápio", icon: "utensils" },
];
const typeIcon = (type: string): IconName => typeOptions.find(option => option.value === type)?.icon ?? "globe";
const typeLabel = (type: string) => typeOptions.find(option => option.value === type)?.label ?? "Site / Link";
const field = cx(fieldClass, "mt-2 min-h-11");
const help = "mt-1.5 text-aux";
const iconButton = cx(focusRing, "inline-flex size-11 items-center justify-center rounded-xl text-graphite-700 transition-colors duration-150 hover:bg-graphite-100 hover:text-ink disabled:cursor-not-allowed disabled:text-graphite-300 disabled:hover:bg-transparent");
const segment = "flex rounded-full border border-graphite-200 bg-graphite-50 p-1";
const segmentOption = cx("relative flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-full px-4 text-aux font-semibold whitespace-nowrap text-graphite-600 transition-colors duration-150 hover:text-ink",
  "has-[:checked]:bg-white has-[:checked]:text-ink has-[:checked]:shadow-card",
  "has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-cobalt-500");

type Row = EditorButtonInput & { key: number };
// Chaves deterministicas (mesmas no servidor e no navegador): a partir de um contador do proprio componente.
const withKeys = (buttons: EditorButtonInput[], first: number): Row[] => buttons.map((button, index) => ({ ...button, key: first + index }));
const plain = (name: string, description: string, theme: string, rows: Row[]): EditorInput =>
  ({ displayName: name, description, theme, buttons: rows.map(({ type, title, destinationUrl, visible }) => ({ type, title, destinationUrl, visible })) });
// Mesma regra visual da página pública (inicial do nome); só apresentação.
const initialOf = (name: string) => {
  const first = new Intl.Segmenter("pt-BR", { granularity: "grapheme" }).segment(name.trim())[Symbol.iterator]().next().value?.segment ?? "";
  return first.toLocaleUpperCase("pt-BR") || "?";
};

export function MenuEditor({ menuId, savedName, feedback, initialInput, initialState, published, publishedDraftRevision }: {
  menuId: string; savedName: string | null; feedback: string | null; initialInput: EditorInput; initialState: SaveState;
  published: boolean; publishedDraftRevision: number | null;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(saveMenuDraftAction, initialState);
  const [, startTransition] = useTransition();
  const start = state.submitted ?? state.saved ?? initialInput;
  const [name, setName] = useState(start.displayName);
  const [description, setDescription] = useState(start.description);
  const [theme, setTheme] = useState(start.theme);
  const [rows, setRows] = useState<Row[]>(() => withKeys(start.buttons, 0));
  const [nextKey, setNextKey] = useState(start.buttons.length);
  const [saved, setSaved] = useState(JSON.stringify(state.saved ?? initialInput));
  const [title, setTitle] = useState(savedName);
  const [handled, setHandled] = useState(state);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [open, setOpen] = useState<number[]>([]);
  // Resultado novo da action: ao salvar, o editor passa a mostrar exatamente o rascunho gravado (normalizado).
  if (handled !== state) {
    setHandled(state);
    setConfirmDiscard(false);
    if (state.status === "SAVED" && state.saved) {
      setName(state.saved.displayName); setDescription(state.saved.description); setTheme(state.saved.theme);
      setRows(withKeys(state.saved.buttons, nextKey)); setNextKey(nextKey + state.saved.buttons.length); setSaved(JSON.stringify(state.saved));
      setTitle(state.saved.displayName || null); setOpen([]);
    }
  }
  const input = plain(name, description, theme, rows);
  const dirty = JSON.stringify(input) !== saved;
  const view = state.view;
  const errorAt = (kind: FieldError["field"], index?: number) => state.errors.some(e => e.field === kind && (index === undefined || e.index === index));
  const rowHasError = (index: number) => state.errors.some(e => e.index === index);
  const isOpen = (row: Row, index: number) => open.includes(row.key) || rowHasError(index);
  const update = (index: number, patch: Partial<EditorButtonInput>) => setRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= rows.length) return;
    const copy = [...rows];
    [copy[index], copy[target]] = [copy[target], copy[index]];
    setRows(copy);
  };
  const toggle = (key: number) => setOpen(open.includes(key) ? open.filter(k => k !== key) : [...open, key]);
  const editorUrl = `/app/nfc/menus/${menuId}`;
  const ready = view.impediments.length === 0;

  // D3: depois de um salvamento recusado por formato, foco no primeiro campo inválido (a linha com erro já abre).
  const focusedFor = useRef<SaveState | null>(null);
  useEffect(() => {
    if (state.status !== "INVALID" || focusedFor.current === state) return;
    focusedFor.current = state;
    const target = firstErrorTarget(state.errors, rows.map(row => row.key));
    if (!target) return;
    const element = document.getElementById(target.id);
    element?.scrollIntoView({ block: "center" });
    element?.focus({ preventScroll: true });
  }, [state, rows]);

  // D4: aviso ao sair com alterações não salvas. beforeunload (recarregar, fechar, externos), links internos e
  // formulários de fora do editor (troca de empresa, sair). Desligado durante o salvamento. Sem manipular o histórico:
  // Voltar do navegador e navegações programáticas de outros componentes não são interceptados (limitação documentada).
  const dialog = useRef<HTMLDialogElement>(null);
  const pendingLeave = useRef<null | (() => void)>(null);
  const leaving = useRef(false);
  useEffect(() => {
    if (!dirty || pending) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => { if (leaving.current) return; event.preventDefault(); event.returnValue = ""; };
    const ask = (proceed: () => void) => { pendingLeave.current = proceed; dialog.current?.showModal(); };
    const onClick = (event: MouseEvent) => {
      const anchor = (event.target as Element | null)?.closest?.("a");
      if (!anchor || leaving.current) return;
      // Saída intencional com confirmação própria (descartar depois de conflito): sem aviso duplicado do navegador.
      if (anchor.getAttribute("data-editor-guard") === "skip" && (!anchor.target || anchor.target === "_self")) { leaving.current = true; return; }
      const internal = isInternalNavigation({ href: anchor.getAttribute("href"), origin: location.origin, currentPath: location.pathname,
        target: anchor.getAttribute("target"), download: anchor.hasAttribute("download"), button: event.button,
        modifier: event.metaKey || event.ctrlKey || event.shiftKey || event.altKey, guard: anchor.getAttribute("data-editor-guard") });
      if (!internal) return;
      event.preventDefault();
      event.stopPropagation();
      const href = anchor.href;
      ask(() => router.push(href));
    };
    const onSubmit = (event: SubmitEvent) => {
      const form = event.target as HTMLFormElement;
      if (leaving.current || form.id === formId || form.getAttribute("data-editor-guard") === "skip") return;
      event.preventDefault();
      event.stopPropagation();
      const submitter = event.submitter;
      ask(() => form.requestSubmit(submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement ? submitter : undefined));
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, [dirty, pending, router]);
  const leave = () => {
    leaving.current = true;
    dialog.current?.close();
    pendingLeave.current?.();
  };

  const badges = editorBadges({ published, publishedDraftRevision, draftRevision: state.draftRevision, dirty });
  const nameCounter = fieldCounter(name, menuTextLimits.displayName);
  const descriptionCounter = fieldCounter(description, menuTextLimits.description);
  const reviewLink = (className?: string) => ready
    ? <Link href={`${editorUrl}/publicar`} prefetch={false} className={fillActionClass({ className })}><FillLayer />Revisar e publicar</Link>
    : <Link href={`${editorUrl}/publicar`} prefetch={false} className={buttonClass({ variant: "secondary", className })}>Revisar e publicar</Link>;
  const saveButton = (className?: string, primary = dirty) => (
    <button type="submit" form={formId} disabled={pending} aria-busy={pending}
      className={primary ? fillActionClass({ className: cx("disabled:opacity-60", className) }) : buttonClass({ variant: "secondary", className })}>
      {primary && <FillLayer />}{pending ? "Salvando…" : "Salvar rascunho"}
    </button>
  );

  return (
    <>
      <PageHeader title={title || "Menu sem nome"} back={{ href: "/app/nfc/menus", label: "Voltar para os menus" }}
        description={<div data-testid="editor-badges" className="flex flex-wrap items-center gap-2 text-aux">
          {badges.map(badge => <span key={badge.key} className={cx("inline-flex min-h-7 items-center gap-1.5 rounded-full px-3 text-xs font-semibold",
            badge.key === "live" && "bg-ink text-paper", badge.key === "pending" && "border border-dashed border-graphite-500 text-graphite-700",
            badge.key === "never" && "border border-dashed border-graphite-500 text-graphite-700", badge.key === "dirty" && "bg-warning-50 text-warning-700")}>
            {(badge.key === "live" || badge.key === "dirty") && <span aria-hidden="true" className={cx("size-1.5 rounded-full", badge.key === "live" ? "bg-lime" : "bg-warning-700")} />}
            {badge.label}</span>)}
          <span className="sr-only" aria-live="polite" data-testid="dirty-state">{dirty ? "Há alterações não salvas." : "Tudo salvo no rascunho."}</span>
        </div>}
        actions={<div className="hidden items-center gap-3 md:flex">
          {dirty
            ? <span aria-disabled="true" title="Salve o rascunho antes de revisar a publicação." className={buttonClass({ variant: "secondary", className: "cursor-not-allowed opacity-50" })}>Revisar e publicar</span>
            : reviewLink()}
          {saveButton()}
        </div>}>
        <NfcTabs active="menus" />
      </PageHeader>

      {feedback && <p role="status" data-testid="editor-feedback" className={noticeClass("success", "mb-6")}>{feedback}</p>}
      <SaveFeedback state={state} editorUrl={editorUrl} confirmDiscard={confirmDiscard} onAskDiscard={() => setConfirmDiscard(true)} rowKeys={rows.map(r => r.key)} />

      <div className="grid gap-8 pb-28 md:pb-0 xl:grid-cols-[minmax(0,1fr)_24rem] xl:gap-14">
        {/* Com JavaScript, o envio e despachado manualmente: o React 19 reinicia o formulario apos uma action enviada
            por <form action>, o que desalinharia radios/checkboxes controlados do estado local. Sem JavaScript,
            o envio nativo continua funcionando (com a limitação documentada: "content" leva o estado inicial). */}
        <form id={formId} action={formAction} data-testid="menu-editor-form" className={cx(cardClass, "min-w-0 self-start")}
          onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); startTransition(() => formAction(data)); }}>
          <input type="hidden" name="menu_id" value={menuId} />
          <input type="hidden" name="base_revision" value={state.draftRevision} />
          <input type="hidden" name="content" value={JSON.stringify(input)} />

          <section aria-labelledby="identity-title" className="relative p-6 sm:p-8">
            <h2 id="identity-title" className="font-display text-h3 font-semibold text-ink">Identidade</h2>
            <p className="mt-1.5 max-w-xl pr-14 text-aux text-graphite-600 md:pr-0">Aparece no topo da página que abre ao tocar na placa.</p>
            <div className="mt-5 grid gap-x-6 md:grid-cols-[4rem_minmax(0,1fr)]">
              <span aria-hidden="true" className={cx("absolute top-6 right-6 grid size-10 place-items-center rounded-full font-sans text-base font-bold sm:top-8 sm:right-8 md:static md:mt-7 md:size-16 md:text-2xl",
                theme === "DARK" ? "bg-[#2dd4bf] text-[#042f2e]" : "bg-[#0f766e] text-white")}>{initialOf(name)}</span>
              <div className="min-w-0">
                <div className="flex items-baseline justify-between gap-3">
                  <label htmlFor={fieldId("displayName")} className={labelClass}>Nome do estabelecimento</label>
                  <span data-testid="counter-name" className={cx("text-aux tabular-nums", nameCounter.valid ? "text-graphite-600" : "font-semibold text-danger-700")}>{nameCounter.count}/{nameCounter.limit}</span>
                </div>
                <input id={fieldId("displayName")} value={name} onChange={e => setName(e.target.value)} maxLength={320} autoComplete="off"
                  aria-invalid={errorAt("displayName")} aria-describedby="menu-name-help" className={field} />
                <p id="menu-name-help" className={cx(help, errorAt("displayName") ? "text-danger-700" : "text-graphite-600")}>
                  {errorAt("displayName") ? "Nome inválido: até 80 caracteres, em uma linha." : "Obrigatório para publicar. A inicial do nome aparece no lugar da logo."}
                </p>
                <div className="mt-5 flex items-baseline justify-between gap-3">
                  <label htmlFor={fieldId("description")} className={labelClass}>Descrição <span className="font-medium text-graphite-600">(opcional)</span></label>
                  <span className={cx("text-aux tabular-nums", descriptionCounter.valid ? "text-graphite-600" : "font-semibold text-danger-700")}>{descriptionCounter.count}/{descriptionCounter.limit}</span>
                </div>
                <input id={fieldId("description")} value={description} onChange={e => setDescription(e.target.value)} maxLength={640} autoComplete="off"
                  aria-invalid={errorAt("description")} aria-describedby="menu-description-help" className={field} />
                <p id="menu-description-help" className={cx(help, errorAt("description") ? "text-danger-700" : "text-graphite-600")}>
                  {errorAt("description") ? "Descrição inválida: até 160 caracteres, em uma linha." : "Até 160 caracteres, em uma linha."}
                </p>
                <fieldset className="mt-5">
                  <legend className={labelClass}>Tema da página</legend>
                  <div className={cx(segment, "mt-2 inline-flex")}>
                    {[{ value: "LIGHT", label: "Claro", swatch: "bg-[#f1f5f9] border border-graphite-300" }, { value: "DARK", label: "Escuro", swatch: "bg-[#0b1220]" }].map((option, index) => (
                      <label key={option.value} className={segmentOption}>
                        <input type="radio" name="theme-choice" value={option.value} checked={theme === option.value} onChange={() => setTheme(option.value)}
                          id={index === 0 ? fieldId("theme") : undefined} className="sr-only" />
                        <span aria-hidden="true" className={cx("size-3.5 rounded-full", option.swatch)} />{option.label}
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>
            </div>
          </section>

          <section aria-labelledby="buttons-title" className="border-t border-graphite-100 p-6 sm:p-8">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="buttons-title" className="font-display text-h3 font-semibold text-ink">Botões</h2>
              <p className="text-aux text-graphite-600 tabular-nums" data-testid="button-count">{rows.length} de {maxButtons} botões (inclui ocultos)</p>
            </div>
            <p className="mt-1.5 text-aux text-graphite-600">Aparecem na ordem abaixo. Ocultos ficam fora da página, mas guardam a vaga.</p>
            {rows.length === 0 && <p className="mt-5 rounded-field border border-dashed border-graphite-300 p-5 text-aux text-graphite-600">Nenhum botão ainda. Adicione links para o site, agendamento ou cardápio.</p>}
            <ol className="mt-5 border-t border-graphite-100">
              {rows.map((row, index) => {
                const id = `button-${row.key}`;
                const expanded = isOpen(row, index);
                const position = index + 1;
                const missing = !row.destinationUrl.trim();
                const titleCounter = fieldCounter(row.title, menuTextLimits.buttonTitle);
                return (
                  <li key={row.key} data-testid="button-row" className={cx("border-b border-graphite-100", expanded && "-mx-6 bg-graphite-50 px-6 sm:-mx-8 sm:px-8")}>
                    <div className="grid min-h-18 grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3.5 py-2.5">
                      <span title={typeLabel(row.type)} className={cx("grid size-10 place-items-center rounded-xl",
                        rowHasError(index) ? "bg-danger-50 text-danger-700" : row.visible ? "bg-graphite-100 text-ink" : "border border-dashed border-graphite-300 text-graphite-500")}>
                        <Icon name={typeIcon(row.type)} className="size-5" /><span className="sr-only">{typeLabel(row.type)}, posição {position}: </span>
                      </span>
                      <div className="min-w-0">
                        <p className="flex min-w-0 items-center gap-2 font-semibold text-ink">
                          <span className={cx("truncate", !row.visible && "text-graphite-600")}>{row.title.trim() || "Botão sem título"}</span>
                          {!row.visible && <span className="shrink-0 rounded-full border border-graphite-300 px-2 py-0.5 text-xs font-semibold text-graphite-700">Oculto</span>}
                        </p>
                        <p className={cx("truncate text-[0.8125rem]", missing ? "font-body text-warning-700" : "font-code text-graphite-600")}>
                          {missing ? "Sem endereço: o botão não aparece até ser completado" : row.destinationUrl}
                        </p>
                      </div>
                      <div className="flex items-center gap-0.5">
                        <button type="button" onClick={() => update(index, { visible: !row.visible })} className={cx(iconButton, "max-md:hidden")}
                          aria-label={`${row.visible ? "Ocultar" : "Mostrar"} o botão nº ${position}`}><Icon name={row.visible ? "eye" : "eyeOff"} /></button>
                        <span aria-hidden="true" className="mx-1.5 h-5 w-px bg-graphite-200 max-md:hidden" />
                        <button type="button" onClick={() => move(index, -1)} disabled={index === 0} className={cx(iconButton, "text-graphite-600 max-md:hidden")}
                          aria-label={`Subir o botão nº ${position}`}><Icon name="arrowUp" /></button>
                        <button type="button" onClick={() => move(index, 1)} disabled={index === rows.length - 1} className={cx(iconButton, "text-graphite-600 max-md:hidden")}
                          aria-label={`Descer o botão nº ${position}`}><Icon name="arrowDown" /></button>
                        <button type="button" onClick={() => toggle(row.key)} aria-expanded={expanded} aria-controls={`${id}-body`} className={iconButton}
                          aria-label={`Editar o botão nº ${position}`}><Icon name="chevronDown" className={cx("size-5 transition-transform duration-150", expanded && "rotate-180")} /></button>
                      </div>
                    </div>
                    <div id={`${id}-body`} hidden={!expanded} className="pb-6 md:pl-14">
                      <fieldset>
                        <legend className="sr-only">Botão nº {position}</legend>
                        <span className={labelClass} id={`${id}-type-label`}>Tipo</span>
                        <div role="radiogroup" aria-labelledby={`${id}-type-label`} aria-invalid={errorAt("type", index)} className={cx(segment, "mt-2 max-sm:rounded-2xl")}>
                          {typeOptions.map((option, optionIndex) => (
                            <label key={option.value} className={cx(segmentOption, "px-2 max-sm:min-h-15 max-sm:flex-col max-sm:gap-1 max-sm:rounded-xl max-sm:text-xs max-sm:whitespace-normal")}>
                              <input type="radio" name={`${id}-type-choice`} value={option.value} checked={row.type === option.value}
                                onChange={() => update(index, { type: option.value })} id={optionIndex === 0 ? fieldId("type", row.key) : undefined} className="sr-only" />
                              <Icon name={option.icon} className="size-4" />{option.label}
                            </label>
                          ))}
                        </div>
                        <div className="mt-5 grid gap-5 md:grid-cols-2">
                          <div className="min-w-0">
                            <div className="flex items-baseline justify-between gap-3">
                              <label htmlFor={fieldId("title", row.key)} className={labelClass}>Título</label>
                              <span className={cx("text-aux tabular-nums", titleCounter.valid ? "text-graphite-600" : "font-semibold text-danger-700")}>{titleCounter.count}/{titleCounter.limit}</span>
                            </div>
                            <input id={fieldId("title", row.key)} value={row.title} onChange={e => update(index, { title: e.target.value })} maxLength={160} autoComplete="off"
                              aria-invalid={errorAt("title", index)} aria-describedby={errorAt("title", index) ? `${id}-title-error` : undefined} className={field} />
                            {errorAt("title", index) && <p id={`${id}-title-error`} className={cx(help, "text-danger-700")}>Título inválido: até 40 caracteres, em uma linha.</p>}
                          </div>
                          <div className="min-w-0">
                            <label htmlFor={fieldId("destinationUrl", row.key)} className={labelClass}>Endereço (https://…)</label>
                            <input id={fieldId("destinationUrl", row.key)} value={row.destinationUrl} onChange={e => update(index, { destinationUrl: e.target.value })} maxLength={2048}
                              inputMode="url" autoComplete="off" spellCheck={false} aria-invalid={errorAt("destinationUrl", index)}
                              aria-describedby={`${id}-url-help`} className={cx(field, "font-code")} />
                            <p id={`${id}-url-help`} className={cx(help, errorAt("destinationUrl", index) ? "text-danger-700" : "text-graphite-600")}>
                              {errorAt("destinationUrl", index) ? "Endereço inválido: use https://, domínio em minúsculas e a barra após o domínio, sem espaços, porta, credenciais ou #."
                                : "Exemplo: https://www.exemplo.com.br/ — pode ficar vazio no rascunho."}
                            </p>
                          </div>
                        </div>
                        <label className="mt-4 flex min-h-11 cursor-pointer items-center justify-between gap-4 text-aux font-semibold text-ink">
                          Visível para o público
                          <input type="checkbox" role="switch" checked={row.visible} onChange={e => update(index, { visible: e.target.checked })}
                            className={cx(focusRing, "relative h-7 w-12 shrink-0 cursor-pointer appearance-none rounded-full bg-graphite-300 transition-colors duration-150 checked:bg-ink",
                              "after:absolute after:top-0.5 after:left-0.5 after:size-6 after:rounded-full after:bg-white after:shadow-card after:transition-transform after:duration-150 checked:after:translate-x-5")} />
                        </label>
                        <div className="mt-4 grid grid-cols-2 gap-2 md:hidden">
                          <button type="button" onClick={() => move(index, -1)} disabled={index === 0} className={buttonClass({ variant: "secondary" })}>
                            <Icon name="arrowUp" className="size-4" />Subir<span className="sr-only"> o botão nº {position}</span></button>
                          <button type="button" onClick={() => move(index, 1)} disabled={index === rows.length - 1} className={buttonClass({ variant: "secondary" })}>
                            <Icon name="arrowDown" className="size-4" />Descer<span className="sr-only"> o botão nº {position}</span></button>
                        </div>
                        <div className="mt-4 flex flex-col gap-2 border-t border-graphite-200 pt-3 sm:flex-row sm:items-center sm:justify-between">
                          <p className="text-aux text-graphite-600">Remover libera a vaga quando o rascunho for salvo.</p>
                          <button type="button" onClick={() => setRows(rows.filter((_, i) => i !== index))}
                            className={buttonClass({ variant: "danger", className: "max-sm:w-full" })}>Remover botão<span className="sr-only"> nº {position}</span></button>
                        </div>
                      </fieldset>
                    </div>
                  </li>
                );
              })}
            </ol>
            <div className="mt-5 flex flex-wrap items-center gap-4">
              <button type="button" disabled={rows.length >= maxButtons} className={buttonClass({ variant: "secondary" })}
                onClick={() => { setRows([...rows, { type: "WEBSITE", title: "", destinationUrl: "", visible: true, key: nextKey }]); setOpen([...open, nextKey]); setNextKey(nextKey + 1); }}>
                <Icon name="plus" className="size-4" />Adicionar botão
              </button>
              <span className="text-aux text-graphite-600 tabular-nums">{maxButtons - rows.length} {maxButtons - rows.length === 1 ? "vaga livre" : "vagas livres"}</span>
            </div>
          </section>
        </form>

        <aside aria-labelledby="preview-title" className="min-w-0 space-y-5 xl:sticky xl:top-24 xl:self-start" id="previa">
          <div className="flex items-center justify-between gap-3">
            <h2 id="preview-title" className="font-display text-h3 font-semibold text-ink">Prévia</h2>
            <a href={`${editorUrl}/previa?v=${state.draftRevision}`} target="_blank" rel="noopener" data-editor-guard="skip"
              className={cx(focusRing, "inline-flex min-h-11 items-center gap-1.5 rounded-md text-aux font-semibold text-ink hover:text-cobalt-700")}>
              <Icon name="external" className="size-4" />Abrir em nova aba</a>
          </div>
          <div className="mx-auto w-full max-w-[20rem] rounded-[2.75rem] bg-ink p-2.5 shadow-overlay">
            <iframe key={state.draftRevision} src={`${editorUrl}/previa?v=${state.draftRevision}`} title="Pré-visualização do rascunho salvo"
              className="block h-[36rem] w-full rounded-[2.2rem] bg-white" />
          </div>
          <section className={cx(cardClass, "p-5 text-aux")} data-testid="draft-situation">
            <h3 className="sr-only">Situação do rascunho salvo</h3>
            <p className={cx("flex items-start gap-2.5 border-b border-graphite-100 pb-4", dirty ? "text-warning-700" : "text-graphite-700")}>
              <Icon name={dirty ? "alert" : "check"} className="mt-0.5 size-4" />
              <span>{dirty
                ? <span data-testid="preview-dirty">Suas alterações não salvas ainda não aparecem aqui. Salve para atualizar.</span>
                : "Mostra o rascunho salvo. Alterações ainda não salvas não aparecem aqui."}
                {!view.visitorSeesMenu && <span className="mt-1 block text-warning-700" data-testid="preview-unavailable">Com o rascunho salvo, o visitante veria a página de indisponibilidade.</span>}
              </span>
            </p>
            <dl className="mt-4 space-y-3" data-testid="editor-states">
              <div><dt className="font-semibold text-ink">Na tela</dt>
                <dd className={dirty ? "text-warning-700" : "text-graphite-600"} data-testid="state-local">{dirty ? "Há alterações não salvas: elas ainda não estão no rascunho, na pré-visualização nem na revisão." : "Igual ao rascunho salvo."}</dd></div>
              <div><dt className="font-semibold text-ink">Versão publicada</dt>
                <dd className="text-graphite-600" data-testid="state-published">{!published ? "Nenhuma: este menu ainda não foi publicado."
                  : publishedDraftRevision === state.draftRevision ? "No ar e igual ao rascunho salvo."
                  : "No ar. O rascunho salvo tem alterações que ainda não foram publicadas."}</dd></div>
            </dl>
            <div className="mt-4 border-t border-graphite-100 pt-4">
              <h4 className="font-display text-[0.9375rem] font-semibold text-ink">Para publicar</h4>
              {ready
                ? <p className="mt-2 flex items-center gap-2 font-semibold text-success-700"><Icon name="check" className="size-4" />Pronto para revisar e publicar.</p>
                : <ul className="mt-2 space-y-1.5 text-graphite-700" data-testid="impediments">{view.impediments.map(text =>
                  <li key={text} className="flex items-start gap-2"><span aria-hidden="true" className="mt-1.5 size-1.5 shrink-0 rounded-full bg-warning-700" />{text}</li>)}</ul>}
              {view.notices.length > 0 && <>
                <p className="mt-3 font-semibold text-ink">Não aparecerão para os visitantes:</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-5 text-graphite-700 marker:text-graphite-300" data-testid="notices">
                  {view.notices.map(notice => <li key={notice.position}>Botão nº {notice.position}{notice.title ? ` (${notice.title})` : ""}: {notice.reason}</li>)}
                </ul></>}
              {dirty
                ? <p className={noticeClass("warning", "mt-4 md:hidden")}>Salve o rascunho antes de revisar a publicação.</p>
                : reviewLink("mt-4 w-full md:hidden")}
              {dirty && <p className="mt-4 hidden text-graphite-600 md:block">Salve o rascunho antes de revisar a publicação.</p>}
            </div>
          </section>
        </aside>
      </div>

      {/* Celular: barra fixa com acesso à prévia salva e salvar; respeita a área segura e não cobre o foco (scroll-padding). */}
      <div data-editor-bar className="fixed inset-x-0 bottom-0 z-20 flex gap-2.5 border-t border-graphite-200 bg-white/95 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur md:hidden">
        <a href="#previa" className={buttonClass({ variant: "secondary", className: "flex-1" })}><Icon name="phone" className="size-4" />Ver prévia</a>
        {saveButton("flex-1", true)}
      </div>

      <dialog ref={dialog} data-testid="leave-dialog" aria-labelledby="leave-title" aria-describedby="leave-text"
        className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-card border border-graphite-200 bg-white p-6 text-ink shadow-overlay backdrop:bg-ink/50">
        <h2 id="leave-title" className="font-display text-h3 font-semibold">Sair sem salvar?</h2>
        <p id="leave-text" className="mt-2 text-aux text-graphite-600">As alterações que ainda não foram salvas neste menu serão perdidas.</p>
        <div className="mt-6 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
          <button type="button" onClick={leave} className={buttonClass({ variant: "secondary" })}>Sair sem salvar</button>
          <button type="button" autoFocus onClick={() => dialog.current?.close()} className={buttonClass()}>Continuar editando</button>
        </div>
      </dialog>
    </>
  );
}

const fieldLabel = (error: FieldError) => {
  const position = (error.index ?? 0) + 1;
  switch (error.field) {
    case "displayName": return "Nome do estabelecimento";
    case "description": return "Descrição";
    case "theme": return "Tema da página";
    case "type": return `Tipo do botão nº ${position}`;
    case "title": return `Título do botão nº ${position}`;
    case "destinationUrl": return `Endereço do botão nº ${position}`;
    default: return null;
  }
};

function SaveFeedback({ state, editorUrl, confirmDiscard, onAskDiscard, rowKeys }: {
  state: SaveState; editorUrl: string; confirmDiscard: boolean; onAskDiscard: () => void; rowKeys: number[];
}) {
  const small = buttonClass({ variant: "secondary" });
  if (state.status === "IDLE") return null;
  if (state.status === "SAVED") {
    return <p role="status" data-testid="save-feedback" className={noticeClass("success", "mb-6")}>Rascunho salvo. A versão pública não mudou.</p>;
  }
  if (state.status === "CONFLICT") {
    return (
      <div role="alert" data-testid="save-conflict" className={noticeClass("warning", "mb-6")}>
        <p className="font-medium">Outra pessoa salvou este menu depois que você abriu o editor.</p>
        <p className="mt-1">Suas alterações continuam aqui, mas <strong>não foram salvas</strong> e nada foi sobrescrito. Compare com a versão atual e refaça o que for preciso.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a href={editorUrl} target="_blank" rel="noopener" data-editor-guard="skip" className={small}>Abrir a versão atual em nova aba</a>
          {confirmDiscard
            ? <a href={editorUrl} data-editor-guard="skip" className={buttonClass({ variant: "danger" })} data-testid="confirm-discard">Sim, descartar minhas alterações e carregar a versão atual</a>
            : <button type="button" onClick={onAskDiscard} className={small}>Descartar minhas alterações e carregar a versão atual</button>}
        </div>
      </div>
    );
  }
  if (state.status === "INVALID") {
    // D3: resumo com links para os campos (ordem visual); o foco vai para o primeiro campo inválido.
    const seen = new Set<string>();
    const links = state.errors.flatMap(error => {
      const label = fieldLabel(error);
      const target = firstErrorTarget([error], rowKeys);
      if (!label || !target || target.id === errorSummaryId || seen.has(target.id)) return [];
      seen.add(target.id);
      return [{ label, id: target.id }];
    });
    return (
      <div role="alert" data-testid="save-feedback" id={errorSummaryId} tabIndex={-1} className={noticeClass("danger", "mb-6")}>
        <p>Alguns campos estão inválidos. Corrija os itens destacados e salve novamente.</p>
        {links.length > 0 && <ul className="mt-1 list-disc pl-5">{links.map(link =>
          <li key={link.id}><a href={`#${link.id}`} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">{link.label}</a></li>)}</ul>}
      </div>
    );
  }
  const text = state.status === "FORBIDDEN" ? "Este menu não está disponível para a empresa selecionada. Atualize a página."
    : state.status === "UNKNOWN" ? "Não foi possível confirmar o salvamento. Suas alterações continuam aqui; recarregue a página em outra aba para conferir antes de salvar de novo."
    : "Não foi possível salvar agora. Suas alterações continuam aqui; tente novamente.";
  return <p role="alert" data-testid="save-feedback" className={noticeClass("danger", "mb-6")}>{text}</p>;
}
