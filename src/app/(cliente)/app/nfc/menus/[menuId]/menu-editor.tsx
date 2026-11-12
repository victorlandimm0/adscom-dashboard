"use client";

import { useActionState, useState, useTransition } from "react";
import type { EditorButtonInput, EditorInput, FieldError, SaveState } from "@/lib/nfc/menu-editor";
import { saveMenuDraftAction } from "../actions";

// Editor do rascunho (08D.1). Estado local; "Salvar rascunho" envia o conteudo inteiro com a revisao-base.
// Em conflito ou erro, o texto digitado permanece (inclusive sem JavaScript, via estado da action).
const maxButtons = 10;
const typeOptions = [
  { value: "WEBSITE", label: "Site / Link" },
  { value: "SCHEDULING", label: "Agendamento" },
  { value: "FOOD_MENU", label: "Cardápio" },
] as const;
const field = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-teal-700 aria-[invalid=true]:border-red-500";
const small = "min-h-11 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-teal-700 disabled:opacity-50";

type Row = EditorButtonInput & { key: number };
// Chaves deterministicas (mesmas no servidor e no navegador): a partir de um contador do proprio componente.
const withKeys = (buttons: EditorButtonInput[], first: number): Row[] => buttons.map((button, index) => ({ ...button, key: first + index }));
const plain = (name: string, description: string, theme: string, rows: Row[]): EditorInput =>
  ({ displayName: name, description, theme, buttons: rows.map(({ type, title, destinationUrl, visible }) => ({ type, title, destinationUrl, visible })) });

export function MenuEditor({ menuId, initialInput, initialState, published, publishedDraftRevision }: {
  menuId: string; initialInput: EditorInput; initialState: SaveState; published: boolean; publishedDraftRevision: number | null;
}) {
  const [state, formAction, pending] = useActionState(saveMenuDraftAction, initialState);
  const [, startTransition] = useTransition();
  const start = state.submitted ?? state.saved ?? initialInput;
  const [name, setName] = useState(start.displayName);
  const [description, setDescription] = useState(start.description);
  const [theme, setTheme] = useState(start.theme);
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
      setName(state.saved.displayName); setDescription(state.saved.description); setTheme(state.saved.theme);
      setRows(withKeys(state.saved.buttons, nextKey)); setNextKey(nextKey + state.saved.buttons.length); setSaved(JSON.stringify(state.saved));
    }
  }
  const input = plain(name, description, theme, rows);
  const dirty = JSON.stringify(input) !== saved;
  const view = state.view;
  const errorAt = (kind: FieldError["field"], index?: number) => state.errors.some(e => e.field === kind && (index === undefined || e.index === index));
  const update = (index: number, patch: Partial<EditorButtonInput>) => setRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= rows.length) return;
    const copy = [...rows];
    [copy[index], copy[target]] = [copy[target], copy[index]];
    setRows(copy);
  };
  const editorUrl = `/app/nfc/menus/${menuId}`;

  return (
    <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
      {/* Com JavaScript, o envio e despachado manualmente: o React 19 reinicia o formulario apos uma action enviada
          por <form action>, o que desalinharia radios/checkboxes controlados do estado local. Sem JavaScript,
          o envio nativo continua funcionando (progressive enhancement). */}
      <form action={formAction} className="space-y-6" data-testid="menu-editor-form"
        onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); startTransition(() => formAction(data)); }}>
        <input type="hidden" name="menu_id" value={menuId} />
        <input type="hidden" name="base_revision" value={state.draftRevision} />
        <input type="hidden" name="content" value={JSON.stringify(input)} />

        <SaveFeedback state={state} editorUrl={editorUrl} confirmDiscard={confirmDiscard} onAskDiscard={() => setConfirmDiscard(true)} />

        <section aria-labelledby="identity-title" className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 id="identity-title" className="text-lg font-semibold text-slate-900">Identidade</h2>
          <label htmlFor="menu-name" className="mt-4 block text-sm font-medium text-slate-700">Nome do estabelecimento</label>
          <input id="menu-name" value={name} onChange={e => setName(e.target.value)} maxLength={320} autoComplete="off"
            aria-invalid={errorAt("displayName")} aria-describedby="menu-name-help" className={field} />
          <p id="menu-name-help" className={`mt-1 text-sm ${errorAt("displayName") ? "text-red-700" : "text-slate-600"}`}>
            {errorAt("displayName") ? "Nome inválido: até 80 caracteres, em uma linha." : "Até 80 caracteres. Obrigatório para publicar."}
          </p>
          <label htmlFor="menu-description" className="mt-4 block text-sm font-medium text-slate-700">Descrição (opcional)</label>
          <input id="menu-description" value={description} onChange={e => setDescription(e.target.value)} maxLength={640} autoComplete="off"
            aria-invalid={errorAt("description")} aria-describedby="menu-description-help" className={field} />
          <p id="menu-description-help" className={`mt-1 text-sm ${errorAt("description") ? "text-red-700" : "text-slate-600"}`}>
            {errorAt("description") ? "Descrição inválida: até 160 caracteres, em uma linha." : "Até 160 caracteres, em uma linha."}
          </p>
          <fieldset className="mt-4">
            <legend className="text-sm font-medium text-slate-700">Tema</legend>
            <div className="mt-2 flex gap-4">
              {[{ value: "LIGHT", label: "Claro" }, { value: "DARK", label: "Escuro" }].map(option => (
                <label key={option.value} className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="radio" name="theme-choice" value={option.value} checked={theme === option.value} onChange={() => setTheme(option.value)} className="h-4 w-4" />
                  {option.label}
                </label>
              ))}
            </div>
          </fieldset>
        </section>

        <section aria-labelledby="buttons-title" className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="buttons-title" className="text-lg font-semibold text-slate-900">Botões</h2>
            <p className="text-sm text-slate-600" data-testid="button-count">{rows.length} de {maxButtons} botões (inclui ocultos)</p>
          </div>
          {rows.length === 0 && <p className="mt-4 text-sm text-slate-600">Nenhum botão ainda. Adicione links para o site, agendamento ou cardápio.</p>}
          <ol className="mt-4 space-y-4">
            {rows.map((row, index) => {
              const id = `button-${row.key}`;
              return (
                <li key={row.key} className="rounded-lg border border-slate-200 bg-slate-50 p-4" data-testid="button-row">
                  <fieldset>
                    <legend className="text-sm font-semibold text-slate-800">Botão nº {index + 1}{row.visible ? "" : " (oculto)"}</legend>
                    <div className="mt-3 grid gap-3">
                      <div>
                        <label htmlFor={`${id}-type`} className="block text-sm font-medium text-slate-700">Tipo</label>
                        <select id={`${id}-type`} value={row.type} onChange={e => update(index, { type: e.target.value })} aria-invalid={errorAt("type", index)} className={field}>
                          {typeOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                        </select>
                      </div>
                      <div>
                        <label htmlFor={`${id}-title`} className="block text-sm font-medium text-slate-700">Título</label>
                        <input id={`${id}-title`} value={row.title} onChange={e => update(index, { title: e.target.value })} maxLength={160} autoComplete="off"
                          aria-invalid={errorAt("title", index)} aria-describedby={errorAt("title", index) ? `${id}-title-error` : undefined} className={field} />
                        {errorAt("title", index) && <p id={`${id}-title-error`} className="mt-1 text-sm text-red-700">Título inválido: até 40 caracteres, em uma linha.</p>}
                      </div>
                    </div>
                    <label htmlFor={`${id}-url`} className="mt-3 block text-sm font-medium text-slate-700">Endereço (https://…)</label>
                    <input id={`${id}-url`} value={row.destinationUrl} onChange={e => update(index, { destinationUrl: e.target.value })} maxLength={2048}
                      inputMode="url" autoComplete="off" spellCheck={false} aria-invalid={errorAt("destinationUrl", index)}
                      aria-describedby={`${id}-url-help`} className={`${field} font-mono`} />
                    <p id={`${id}-url-help`} className={`mt-1 text-sm ${errorAt("destinationUrl", index) ? "text-red-700" : "text-slate-600"}`}>
                      {errorAt("destinationUrl", index) ? "Endereço inválido: use https://, domínio em minúsculas e a barra após o domínio, sem espaços, porta, credenciais ou #."
                        : "Exemplo: https://www.exemplo.com.br/ — pode ficar vazio no rascunho."}
                    </p>
                    <label className="mt-3 flex min-h-11 items-center gap-2 text-sm">
                      <input type="checkbox" checked={row.visible} onChange={e => update(index, { visible: e.target.checked })} className="h-4 w-4" />
                      Visível para o público
                    </label>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" onClick={() => move(index, -1)} disabled={index === 0} className={small}>Subir<span className="sr-only"> o botão nº {index + 1}</span></button>
                      <button type="button" onClick={() => move(index, 1)} disabled={index === rows.length - 1} className={small}>Descer<span className="sr-only"> o botão nº {index + 1}</span></button>
                      <button type="button" onClick={() => setRows(rows.filter((_, i) => i !== index))} className={small}>Remover<span className="sr-only"> o botão nº {index + 1}</span></button>
                    </div>
                  </fieldset>
                </li>
              );
            })}
          </ol>
          <button type="button" disabled={rows.length >= maxButtons} className={`${small} mt-4`}
            onClick={() => { setRows([...rows, { type: "WEBSITE", title: "", destinationUrl: "", visible: true, key: nextKey }]); setNextKey(nextKey + 1); }}>
            Adicionar botão
          </button>
        </section>

        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={pending} aria-busy={pending}
            className="min-h-11 rounded-lg bg-teal-800 px-4 py-2 font-medium text-white hover:bg-teal-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:cursor-wait disabled:opacity-60">
            {pending ? "Salvando…" : "Salvar rascunho"}
          </button>
          <p className="text-sm text-slate-600" aria-live="polite" data-testid="dirty-state">{dirty ? "Há alterações não salvas." : "Tudo salvo no rascunho."}</p>
        </div>
        <p className="text-sm text-slate-600">Salvar não muda a página pública. Os visitantes só veem a versão publicada.</p>
      </form>

      <aside aria-labelledby="situation-title" className="space-y-6">
        <section className="rounded-xl border border-slate-200 bg-white p-6" data-testid="draft-situation">
          <h2 id="situation-title" className="text-lg font-semibold text-slate-900">Situação do rascunho salvo</h2>
          <dl className="mt-3 space-y-2 text-sm" data-testid="editor-states">
            <div><dt className="font-medium text-slate-800">Na tela</dt>
              <dd className={dirty ? "text-amber-900" : "text-slate-600"} data-testid="state-local">{dirty ? "Há alterações não salvas: elas ainda não estão no rascunho, na pré-visualização nem na revisão." : "Igual ao rascunho salvo."}</dd></div>
            <div><dt className="font-medium text-slate-800">Rascunho salvo</dt>
              <dd className="text-slate-600">Privado. É o que aparece na pré-visualização e o que será revisado e publicado.</dd></div>
            <div><dt className="font-medium text-slate-800">Versão publicada</dt>
              <dd className="text-slate-600" data-testid="state-published">{!published ? "Nenhuma: este menu ainda não foi publicado."
                : publishedDraftRevision === state.draftRevision ? "No ar e igual ao rascunho salvo."
                : "No ar. O rascunho salvo tem alterações que ainda não foram publicadas."}</dd></div>
          </dl>
          {view.impediments.length === 0
            ? <p className="mt-3 text-sm text-teal-900">Pronto para revisar e publicar.</p>
            : <><p className="mt-3 text-sm font-medium text-slate-800">Para publicar falta:</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700" data-testid="impediments">{view.impediments.map(text => <li key={text}>{text}</li>)}</ul></>}
          {view.notices.length > 0 && <>
            <p className="mt-4 text-sm font-medium text-slate-800">Não aparecerão para os visitantes:</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-700" data-testid="notices">
              {view.notices.map(notice => <li key={notice.position}>Botão nº {notice.position}{notice.title ? ` (${notice.title})` : ""}: {notice.reason}</li>)}
            </ul></>}
          {dirty
            ? <p className="mt-4 text-sm text-amber-900">Salve o rascunho antes de revisar a publicação.</p>
            : <a href={`${editorUrl}/publicar`} className="mt-4 inline-flex min-h-11 items-center rounded-lg border border-teal-800 px-4 py-2 text-sm font-medium text-teal-800 hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-teal-700">Revisar e publicar</a>}
        </section>
        <section aria-labelledby="preview-title" className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 id="preview-title" className="text-lg font-semibold text-slate-900">Pré-visualização</h2>
          <p className="mt-1 text-sm text-slate-600">Rascunho salvo, exatamente como o visitante veria. Não é público.</p>
          {dirty && <p className="mt-2 text-sm text-amber-900" data-testid="preview-dirty">Suas alterações não salvas ainda não aparecem aqui. Salve para atualizar.</p>}
          {!view.visitorSeesMenu && <p className="mt-2 text-sm text-amber-900" data-testid="preview-unavailable">Com o rascunho salvo, o visitante veria a página de indisponibilidade.</p>}
          <iframe key={state.draftRevision} src={`${editorUrl}/previa?v=${state.draftRevision}`} title="Pré-visualização do rascunho salvo"
            className="mt-3 h-[36rem] w-full rounded-lg border border-slate-200" />
          <a href={`${editorUrl}/previa?v=${state.draftRevision}`} target="_blank" rel="noopener" className="mt-3 inline-block text-sm font-medium text-teal-800 hover:underline">Abrir em nova aba</a>
        </section>
      </aside>
    </div>
  );
}

function SaveFeedback({ state, editorUrl, confirmDiscard, onAskDiscard }: { state: SaveState; editorUrl: string; confirmDiscard: boolean; onAskDiscard: () => void }) {
  if (state.status === "IDLE") return null;
  if (state.status === "SAVED") {
    return <p role="status" data-testid="save-feedback" className="rounded-lg border border-teal-200 bg-white p-4 text-sm text-teal-900">Rascunho salvo. A versão pública não mudou.</p>;
  }
  if (state.status === "CONFLICT") {
    return (
      <div role="alert" data-testid="save-conflict" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        <p className="font-medium">Outra pessoa salvou este menu depois que você abriu o editor.</p>
        <p className="mt-1">Suas alterações continuam aqui, mas <strong>não foram salvas</strong> e nada foi sobrescrito. Compare com a versão atual e refaça o que for preciso.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a href={editorUrl} target="_blank" rel="noopener" className={small}>Abrir a versão atual em nova aba</a>
          {confirmDiscard
            ? <a href={editorUrl} className={`${small} border-red-300 text-red-800`} data-testid="confirm-discard">Sim, descartar minhas alterações e carregar a versão atual</a>
            : <button type="button" onClick={onAskDiscard} className={small}>Descartar minhas alterações e carregar a versão atual</button>}
        </div>
      </div>
    );
  }
  const text = state.status === "INVALID" ? "Alguns campos estão inválidos. Corrija os itens destacados e salve novamente."
    : state.status === "FORBIDDEN" ? "Este menu não está disponível para a empresa selecionada. Atualize a página."
    : state.status === "UNKNOWN" ? "Não foi possível confirmar o salvamento. Suas alterações continuam aqui; recarregue a página em outra aba para conferir antes de salvar de novo."
    : "Não foi possível salvar agora. Suas alterações continuam aqui; tente novamente.";
  return <p role="alert" data-testid="save-feedback" className="rounded-lg border border-red-200 bg-white p-4 text-sm text-red-800">{text}</p>;
}
