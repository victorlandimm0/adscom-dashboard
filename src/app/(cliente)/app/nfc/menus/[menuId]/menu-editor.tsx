"use client";

import { useActionState, useState, useTransition } from "react";
import type { EditorButtonInput, EditorInput, FieldError, SaveState } from "@/lib/nfc/menu-editor";
import { saveMenuDraftAction } from "../actions";
import { buttonClass } from "@/components/ui/button";
import { fieldClass, labelClass } from "@/components/ui/field";
import { noticeClass } from "@/components/ui/status";
import { cardClass } from "@/components/ui/surface";
import { menuAccentFrom } from "@/lib/nfc/place-color";

// Editor do rascunho (08D.1). Estado local; "Salvar rascunho" envia o conteudo inteiro com a revisao-base.
// Em conflito ou erro, o texto digitado permanece (inclusive sem JavaScript, via estado da action).
const maxButtons = 10;
const typeOptions = [
  { value: "WEBSITE", label: "Site / Link" },
  { value: "SCHEDULING", label: "Agendamento" },
  { value: "FOOD_MENU", label: "Cardápio" },
] as const;
const field = `${fieldClass} mt-2`;
const small = buttonClass({ variant: "secondary", size: "sm" });
const section = `${cardClass} p-6 sm:p-7`;

type Row = EditorButtonInput & { key: number };
// 08F.1: "Avaliar no Google" fica fora da lista comum: no maximo um, sempre na posicao 1, sem titulo (rotulo padronizado).
const google = "GOOGLE_REVIEW";
const isGoogle = (row: { type: string }) => row.type === google;
// Chaves deterministicas (mesmas no servidor e no navegador): a partir de um contador do proprio componente.
const withKeys = (buttons: EditorButtonInput[], first: number): Row[] => buttons.map((button, index) => ({ ...button, key: first + index }));
const plain = (name: string, description: string, theme: string, accent: string, rows: Row[]): EditorInput =>
  ({ displayName: name, description, theme, accent, buttons: [...rows.filter(isGoogle), ...rows.filter(row => !isGoogle(row))]
    .map(({ type, title, destinationUrl, visible }) => ({ type, title: isGoogle({ type }) ? "" : title, destinationUrl, visible })) });

export function MenuEditor({ menuId, initialInput, initialState, published, publishedDraftRevision, suggestedAccent }: {
  menuId: string; initialInput: EditorInput; initialState: SaveState; published: boolean; publishedDraftRevision: number | null;
  suggestedAccent: string | null;
}) {
  const [state, formAction, pending] = useActionState(saveMenuDraftAction, initialState);
  const [, startTransition] = useTransition();
  const start = state.submitted ?? state.saved ?? initialInput;
  const [name, setName] = useState(start.displayName);
  const [description, setDescription] = useState(start.description);
  const [theme, setTheme] = useState(start.theme);
  const [accent, setAccent] = useState(start.accent ?? "");
  const [rows, setRows] = useState<Row[]>(() => withKeys(start.buttons, 0));
  const [nextKey, setNextKey] = useState(start.buttons.length);
  const [saved, setSaved] = useState(JSON.stringify(state.saved ?? initialInput));
  const [handled, setHandled] = useState(state);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // Resultado novo da action: ao salvar, o editor passa a mostrar exatamente o rascunho gravado (normalizado).
  if (handled !== state) {
    setHandled(state);
    setConfirmDiscard(false);
    if (state.status === "SAVED" && state.saved) {
      setName(state.saved.displayName); setDescription(state.saved.description); setTheme(state.saved.theme); setAccent(state.saved.accent ?? "");
      setRows(withKeys(state.saved.buttons, nextKey)); setNextKey(nextKey + state.saved.buttons.length); setSaved(JSON.stringify(state.saved));
    }
  }
  const input = plain(name, description, theme, accent, rows);
  const dirty = JSON.stringify(input) !== saved;
  const view = state.view;
  const errorAt = (kind: FieldError["field"], index?: number) => state.errors.some(e => e.field === kind && (index === undefined || e.index === index));
  const update = (index: number, patch: Partial<EditorButtonInput>) => setRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= rows.length || isGoogle(rows[target])) return;
    const copy = [...rows];
    [copy[index], copy[target]] = [copy[target], copy[index]];
    setRows(copy);
  };
  const editorUrl = `/app/nfc/menus/${menuId}`;

  return (
    <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_23rem]">
      {/* Com JavaScript, o envio e despachado manualmente: o React 19 reinicia o formulario apos uma action enviada
          por <form action>, o que desalinharia radios/checkboxes controlados do estado local. Sem JavaScript,
          o envio nativo continua funcionando (progressive enhancement). */}
      <form action={formAction} className="space-y-6" data-testid="menu-editor-form"
        onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); startTransition(() => formAction(data)); }}>
        <input type="hidden" name="menu_id" value={menuId} />
        <input type="hidden" name="base_revision" value={state.draftRevision} />
        <input type="hidden" name="content" value={JSON.stringify(input)} />

        <SaveFeedback state={state} editorUrl={editorUrl} confirmDiscard={confirmDiscard} onAskDiscard={() => setConfirmDiscard(true)} />

        <section aria-labelledby="identity-title" className={section}>
          <h2 id="identity-title" className="font-display text-h3 font-semibold text-ink">Identidade</h2>
          <label htmlFor="menu-name" className={`${labelClass} mt-5`}>Nome do estabelecimento</label>
          <input id="menu-name" value={name} onChange={e => setName(e.target.value)} maxLength={320} autoComplete="off"
            aria-invalid={errorAt("displayName")} aria-describedby="menu-name-help" className={field} />
          <p id="menu-name-help" className={`mt-1.5 text-aux ${errorAt("displayName") ? "text-danger-700" : "text-graphite-600"}`}>
            {errorAt("displayName") ? "Nome inválido: até 80 caracteres, em uma linha." : "Até 80 caracteres. Obrigatório para publicar."}
          </p>
          <label htmlFor="menu-description" className={`${labelClass} mt-5`}>Descrição (opcional)</label>
          <input id="menu-description" value={description} onChange={e => setDescription(e.target.value)} maxLength={640} autoComplete="off"
            aria-invalid={errorAt("description")} aria-describedby="menu-description-help" className={field} />
          <p id="menu-description-help" className={`mt-1.5 text-aux ${errorAt("description") ? "text-danger-700" : "text-graphite-600"}`}>
            {errorAt("description") ? "Descrição inválida: até 160 caracteres, em uma linha." : "Até 160 caracteres, em uma linha."}
          </p>
          <fieldset className="mt-5">
            <legend className={labelClass}>Tema</legend>
            <div className="mt-2 flex flex-wrap gap-2.5">
              {[{ value: "LIGHT", label: "Claro" }, { value: "DARK", label: "Escuro" }].map(option => (
                <label key={option.value} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-full border border-graphite-300 bg-white px-4 text-aux font-semibold transition-colors duration-150 hover:border-graphite-500 has-[:checked]:border-ink has-[:checked]:ring-1 has-[:checked]:ring-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-cobalt-500">
                  <input type="radio" name="theme-choice" value={option.value} checked={theme === option.value} onChange={() => setTheme(option.value)} className="size-4 accent-ink" />
                  {option.label}
                </label>
              ))}
            </div>
          </fieldset>
          <AccentPicker accent={accent} setAccent={setAccent} theme={theme} suggested={suggestedAccent} invalid={errorAt("accent")} />
        </section>

        <section aria-labelledby="buttons-title" className={section}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="buttons-title" className="font-display text-h3 font-semibold text-ink">Botões</h2>
            <p className="text-aux text-graphite-600" data-testid="button-count">{rows.length} de {maxButtons} botões (inclui ocultos)</p>
          </div>
          <GoogleReview rows={rows} errorAt={errorAt} update={update} small={small}
            onAdd={() => { setRows([{ type: google, title: "", destinationUrl: "", visible: true, key: nextKey }, ...rows]); setNextKey(nextKey + 1); }}
            onRemove={() => setRows(rows.filter(row => !isGoogle(row)))} />
          {rows.length === 0 && <p className="mt-5 rounded-field border border-dashed border-graphite-300 p-5 text-aux text-graphite-600">Nenhum botão ainda. Adicione links para o site, agendamento ou cardápio.</p>}
          <ol className="mt-5 space-y-3">
            {rows.map((row, index) => {
              if (isGoogle(row)) return null;
              const id = `button-${row.key}`;
              return (
                <li key={row.key} className="rounded-field border border-graphite-200 bg-graphite-50 p-4 sm:p-5" data-testid="button-row">
                  <fieldset>
                    <legend className="flex items-center gap-2 text-aux font-semibold text-ink">Botão nº {index + 1}{row.visible ? "" : " (oculto)"}</legend>
                    <div className="mt-4 grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
                      <div>
                        <label htmlFor={`${id}-type`} className={labelClass}>Tipo</label>
                        <select id={`${id}-type`} value={row.type} onChange={e => update(index, { type: e.target.value })} aria-invalid={errorAt("type", index)} className={field}>
                          {typeOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                      </div>
                      <div>
                        <label htmlFor={`${id}-title`} className={labelClass}>Título</label>
                        <input id={`${id}-title`} value={row.title} onChange={e => update(index, { title: e.target.value })} maxLength={160} autoComplete="off"
                          aria-invalid={errorAt("title", index)} aria-describedby={errorAt("title", index) ? `${id}-title-error` : undefined} className={field} />
                        {errorAt("title", index) && <p id={`${id}-title-error`} className="mt-1.5 text-aux text-danger-700">Título inválido: até 40 caracteres, em uma linha.</p>}
                      </div>
                    </div>
                    <label htmlFor={`${id}-url`} className={`${labelClass} mt-4`}>Endereço (https://…)</label>
                    <input id={`${id}-url`} value={row.destinationUrl} onChange={e => update(index, { destinationUrl: e.target.value })} maxLength={2048}
                      inputMode="url" autoComplete="off" spellCheck={false} aria-invalid={errorAt("destinationUrl", index)}
                      aria-describedby={`${id}-url-help`} className={`${field} font-code`} />
                    <p id={`${id}-url-help`} className={`mt-1.5 text-aux ${errorAt("destinationUrl", index) ? "text-danger-700" : "text-graphite-600"}`}>
                      {errorAt("destinationUrl", index) ? "Endereço inválido: use https://, domínio em minúsculas e a barra após o domínio, sem espaços, porta, credenciais ou #."
                        : "Exemplo: https://www.exemplo.com.br/ — pode ficar vazio no rascunho."}
                    </p>
                    <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-2.5 text-aux font-medium text-ink">
                      <input type="checkbox" checked={row.visible} onChange={e => update(index, { visible: e.target.checked })} className="size-4 accent-ink" />
                      Visível para o público
                    </label>
                    <div className="mt-3 flex flex-wrap gap-2 border-t border-graphite-200 pt-3">
                      <button type="button" onClick={() => move(index, -1)} disabled={index === 0 || isGoogle(rows[index - 1])} className={small}>Subir<span className="sr-only"> o botão nº {index + 1}</span></button>
                      <button type="button" onClick={() => move(index, 1)} disabled={index === rows.length - 1} className={small}>Descer<span className="sr-only"> o botão nº {index + 1}</span></button>
                      <button type="button" onClick={() => setRows(rows.filter((_, i) => i !== index))} className={small}>Remover<span className="sr-only"> o botão nº {index + 1}</span></button>
                    </div>
                  </fieldset>
                </li>
              );
            })}
          </ol>
          <button type="button" disabled={rows.length >= maxButtons} className={`${small} mt-5`}
            onClick={() => { setRows([...rows, { type: "WEBSITE", title: "", destinationUrl: "", visible: true, key: nextKey }]); setNextKey(nextKey + 1); }}>
            Adicionar botão
          </button>
        </section>

        <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-graphite-200 bg-paper/95 px-1 py-4">
          <button type="submit" disabled={pending} aria-busy={pending}
            className={buttonClass()}>
            {pending ? "Salvando…" : "Salvar rascunho"}
          </button>
          <p className={`text-aux font-medium ${dirty ? "text-warning-700" : "text-graphite-600"}`} aria-live="polite" data-testid="dirty-state">{dirty ? "Há alterações não salvas." : "Tudo salvo no rascunho."}</p>
        </div>
        <p className="text-aux text-graphite-600">Salvar não muda a página pública. Os visitantes só veem a versão publicada.</p>
      </form>

      <aside aria-labelledby="situation-title" className="space-y-6 xl:sticky xl:top-24 xl:self-start">
        <section className={section} data-testid="draft-situation">
          <h2 id="situation-title" className="font-display text-h3 font-semibold text-ink">Situação do rascunho salvo</h2>
          <dl className="mt-4 space-y-3 text-aux" data-testid="editor-states">
            <div><dt className="font-semibold text-ink">Na tela</dt>
              <dd className={dirty ? "text-warning-700" : "text-graphite-600"} data-testid="state-local">{dirty ? "Há alterações não salvas: elas ainda não estão no rascunho, na pré-visualização nem na revisão." : "Igual ao rascunho salvo."}</dd></div>
            <div><dt className="font-semibold text-ink">Rascunho salvo</dt>
              <dd className="text-graphite-600">Privado. É o que aparece na pré-visualização e o que será revisado e publicado.</dd></div>
            <div><dt className="font-semibold text-ink">Versão publicada</dt>
              <dd className="text-graphite-600" data-testid="state-published">{!published ? "Nenhuma: este menu ainda não foi publicado."
                : publishedDraftRevision === state.draftRevision ? "No ar e igual ao rascunho salvo."
                : "No ar. O rascunho salvo tem alterações que ainda não foram publicadas."}</dd></div>
          </dl>
          {view.impediments.length === 0
            ? <p className="mt-4 flex items-center gap-2 text-aux font-semibold text-success-700"><span aria-hidden="true" className="size-1.5 rounded-full bg-success-700" />Pronto para revisar e publicar.</p>
            : <><p className="mt-4 text-aux font-semibold text-ink">Para publicar falta:</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-aux text-graphite-700 marker:text-graphite-300" data-testid="impediments">{view.impediments.map(text => <li key={text}>{text}</li>)}</ul></>}
          {view.notices.length > 0 && <>
            <p className="mt-4 text-aux font-semibold text-ink">Não aparecerão para os visitantes:</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-aux text-graphite-700 marker:text-graphite-300" data-testid="notices">
              {view.notices.map(notice => <li key={notice.position}>Botão nº {notice.position}{notice.title ? ` (${notice.title})` : ""}: {notice.reason}</li>)}
            </ul></>}
          {dirty
            ? <p className={noticeClass("warning", "mt-5")}>Salve o rascunho antes de revisar a publicação.</p>
            : <a href={`${editorUrl}/publicar`} className={buttonClass({ variant: view.impediments.length === 0 ? "accent" : "secondary", className: "mt-5 w-full" })}>Revisar e publicar</a>}
        </section>
        <section aria-labelledby="preview-title" className={section}>
          <h2 id="preview-title" className="font-display text-h3 font-semibold text-ink">Pré-visualização</h2>
          <p className="mt-1 text-aux text-graphite-600">Rascunho salvo, exatamente como o visitante veria. Não é público.</p>
          {dirty && <p className="mt-3 text-aux text-warning-700" data-testid="preview-dirty">Suas alterações não salvas ainda não aparecem aqui. Salve para atualizar.</p>}
          {!view.visitorSeesMenu && <p className="mt-3 text-aux text-warning-700" data-testid="preview-unavailable">Com o rascunho salvo, o visitante veria a página de indisponibilidade.</p>}
          <iframe key={state.draftRevision} src={`${editorUrl}/previa?v=${state.draftRevision}`} title="Pré-visualização do rascunho salvo"
            className="mx-auto mt-5 block h-[36rem] w-full max-w-[22rem] rounded-[1.75rem] border-[6px] border-ink bg-white" />
          <a href={`${editorUrl}/previa?v=${state.draftRevision}`} target="_blank" rel="noopener" className="mt-4 inline-flex min-h-11 items-center text-aux font-semibold text-cobalt-500 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt-500">Abrir em nova aba</a>
        </section>
      </aside>
    </div>
  );
}

function SaveFeedback({ state, editorUrl, confirmDiscard, onAskDiscard }: { state: SaveState; editorUrl: string; confirmDiscard: boolean; onAskDiscard: () => void }) {
  if (state.status === "IDLE") return null;
  if (state.status === "SAVED") {
    return <p role="status" data-testid="save-feedback" className={noticeClass("success")}>Rascunho salvo. A versão pública não mudou.</p>;
  }
  if (state.status === "CONFLICT") {
    return (
      <div role="alert" data-testid="save-conflict" className={noticeClass("warning")}>
        <p className="font-medium">Outra pessoa salvou este menu depois que você abriu o editor.</p>
        <p className="mt-1">Suas alterações continuam aqui, mas <strong>não foram salvas</strong> e nada foi sobrescrito. Compare com a versão atual e refaça o que for preciso.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a href={editorUrl} target="_blank" rel="noopener" className={small}>Abrir a versão atual em nova aba</a>
          {confirmDiscard
            ? <a href={editorUrl} className={buttonClass({ variant: "danger", size: "sm" })} data-testid="confirm-discard">Sim, descartar minhas alterações e carregar a versão atual</a>
            : <button type="button" onClick={onAskDiscard} className={small}>Descartar minhas alterações e carregar a versão atual</button>}
        </div>
      </div>
    );
  }
  const text = state.status === "INVALID" ? "Alguns campos estão inválidos. Corrija os itens destacados e salve novamente."
    : state.status === "FORBIDDEN" ? "Este menu não está disponível para a empresa selecionada. Atualize a página."
    : state.status === "UNKNOWN" ? "Não foi possível confirmar o salvamento. Suas alterações continuam aqui; recarregue a página em outra aba para conferir antes de salvar de novo."
    : "Não foi possível salvar agora. Suas alterações continuam aqui; tente novamente.";
  return <p role="alert" data-testid="save-feedback" className={noticeClass("danger")}>{text}</p>;
}

// 08F.1: cartao proprio do "Avaliar no Google" (sem titulo e sem reordenacao). O link so e aceito nos formatos oficiais;
// o banco revalida tudo. Oculto continua contando nas 10 vagas e so some do publico depois de publicado.
function GoogleReview({ rows, errorAt, update, onAdd, onRemove, small }: {
  rows: Row[]; errorAt: (kind: FieldError["field"], index?: number) => boolean; update: (index: number, patch: Partial<EditorButtonInput>) => void;
  onAdd: () => void; onRemove: () => void; small: string;
}) {
  const index = rows.findIndex(isGoogle);
  if (index < 0) {
    return (
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-field border border-dashed border-graphite-300 p-4" data-testid="google-review-empty">
        <p className="text-aux text-graphite-600">Peça avaliações no Google com um botão em destaque, sempre no topo do menu.</p>
        <button type="button" onClick={onAdd} disabled={rows.length >= maxButtons} className={small} data-testid="add-google-review">Adicionar “Avaliar no Google”</button>
      </div>
    );
  }
  const row = rows[index];
  const invalid = errorAt("destinationUrl", index);
  return (
    <div className="mt-5 rounded-field border border-ink bg-white p-4 sm:p-5" data-testid="google-review-row">
      <fieldset>
        <legend className="text-aux font-semibold text-ink">Botão nº 1 — Avaliar no Google{row.visible ? "" : " (oculto)"}</legend>
        <p className="mt-1 text-aux text-graphite-600">Fica sempre em primeiro, com destaque. O texto do botão é padronizado.</p>
        <label htmlFor="google-review-url" className={`${labelClass} mt-4`}>Link de avaliação do Google</label>
        <input id="google-review-url" value={row.destinationUrl} onChange={e => update(index, { destinationUrl: e.target.value })} maxLength={2048}
          inputMode="url" autoComplete="off" spellCheck={false} aria-invalid={invalid} aria-describedby="google-review-url-help" className={`${fieldClass} mt-2 font-code`} />
        <p id="google-review-url-help" className={`mt-1.5 text-aux ${invalid ? "text-danger-700" : "text-graphite-600"}`}>
          {invalid ? "Link inválido. Use o link de avaliação do Perfil da Empresa no Google (https://g.page/r/…/review) ou https://search.google.com/local/writereview?placeid=…"
            : "No Perfil da Empresa no Google, use “Pedir avaliações” e cole o link (https://g.page/r/…/review). Busca ou página do Maps não são aceitas."}
        </p>
        <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-2.5 text-aux font-medium text-ink">
          <input type="checkbox" checked={row.visible} onChange={e => update(index, { visible: e.target.checked })} className="size-4 accent-ink" />
          Visível para o público
        </label>
        <div className="mt-3 border-t border-graphite-200 pt-3">
          <button type="button" onClick={onRemove} className={small}>Remover<span className="sr-only"> o botão Avaliar no Google</span></button>
        </div>
      </fieldset>
    </div>
  );
}

// Etapa 4 ("Chegada"): cor do menu CONFIRMADA pelo estabelecimento. A sugestao vem da foto de perfil/capa do rascunho;
// o servidor calcula o trio com contraste garantido para o tema e a publicacao congela esse trio.
const adscom = "#1558C9";
function AccentPicker({ accent, setAccent, theme, suggested, invalid }: {
  accent: string; setAccent: (value: string) => void; theme: string; suggested: string | null; invalid: boolean;
}) {
  const mode = accent === "" ? "adscom" : suggested && accent.toUpperCase() === suggested ? "suggested" : "custom";
  const [custom, setCustom] = useState(mode === "custom" ? accent : suggested ?? "#C2410C");
  const themeKey = theme === "DARK" ? "DARK" : "LIGHT";
  const palette = menuAccentFrom(accent === "" ? adscom : accent, themeKey);
  const option = "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-full border border-graphite-300 bg-white px-4 text-aux font-semibold transition-colors duration-150 hover:border-graphite-500 has-[:checked]:border-ink has-[:checked]:ring-1 has-[:checked]:ring-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-cobalt-500";
  const swatch = (color: string) => <span aria-hidden="true" className="size-4 rounded-full border border-graphite-300" style={{ background: color }} />;
  return (
    <fieldset className="mt-5" data-testid="accent-picker">
      <legend className={labelClass}>Cor do menu</legend>
      <p className="mt-1 text-aux text-graphite-600">Usada no botão principal, nos ícones e nos detalhes. O contraste é ajustado automaticamente para o tema.</p>
      <div className="mt-2 flex flex-wrap gap-2.5">
        {suggested && (
          <label className={option}>
            <input type="radio" name="accent-choice" checked={mode === "suggested"} onChange={() => setAccent(suggested)} className="size-4 accent-ink" />
            {swatch(suggested)}Sugestão da foto
          </label>
        )}
        <label className={option}>
          <input type="radio" name="accent-choice" checked={mode === "adscom"} onChange={() => setAccent("")} className="size-4 accent-ink" />
          {swatch(adscom)}Padrão ADSCOM
        </label>
        <label className={option}>
          <input type="radio" name="accent-choice" checked={mode === "custom"} onChange={() => setAccent(custom.toUpperCase())} className="size-4 accent-ink" />
          Outra cor
          <input type="color" aria-label="Escolher outra cor" value={custom.toLowerCase()} className="h-7 w-9 cursor-pointer rounded border border-graphite-300 bg-white p-0.5"
            onChange={e => { setCustom(e.target.value); setAccent(e.target.value.toUpperCase()); }} />
        </label>
      </div>
      {!suggested && <p className="mt-2 text-aux text-graphite-600">Envie uma foto de perfil com cores da marca para receber uma sugestão.</p>}
      {palette && (
        <div className="mt-3 flex flex-wrap items-center gap-3" data-testid="accent-sample">
          <span className="inline-flex min-h-10 items-center rounded-full px-4 text-aux font-semibold" style={{ background: palette.color, color: palette.onColor }}>Botão principal</span>
          <span className="inline-flex items-center gap-2 text-aux text-graphite-600">{swatch(palette.inkColor)}Ícones e detalhes</span>
        </div>
      )}
      {invalid && <p className="mt-1.5 text-aux text-danger-700">Cor inválida. Escolha a sugestão, o padrão ou outra cor.</p>}
    </fieldset>
  );
}
