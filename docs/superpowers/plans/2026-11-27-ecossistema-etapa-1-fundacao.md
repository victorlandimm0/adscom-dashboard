# Etapa 1 (fundação): plano de implementação

> **Para agentes:** executar tarefa por tarefa (superpowers:executing-plans). Pasta de trabalho: `C:\Projetos\ADSCOM\adscom-dashboard-visual` (branch `visual/identidade-guia`). Sem commit.

**Objetivo:** dar a todo o Dashboard a mesma navegação por espaços (Visão geral, Inteligência, NFC, Agent e Solutions), o mesmo movimento e um modelo único de página "em breve".

**Arquitetura:** os espaços são dados puros, testados com `node --test`. A navegação é um componente de cliente que lê esses dados. As páginas futuras usam um componente de servidor, `FutureFeature`. Sem dependências novas.

**Stack:** Next.js 16 (App Router), React 19, Tailwind 4 e `useLinkStatus` do `next/link`.

**Spec:** `docs/superpowers/specs/2026-11-27-ecossistema-saas-design.md` (pasta `main`).

## Restrições globais

- Cores apenas dos tokens: `ink`, `paper`, `cobalt-*`, `lime-*` e `graphite-*`. O lima só aparece no que está no ar.
- Tempos de 120, 200 e 320 ms, com a curva `ease-out-soft`. Com `prefers-reduced-motion`, as transições já são zeradas no `globals.css`.
- Os títulos `<h1>` das seis rotas não mudam, porque os testes HTTP os verificam. O `data-testid="current-organization"` também fica.
- `prefetch={false}` em todos os links do Dashboard, como hoje.
- Não editar `menu-editor.tsx` nem `menus/[menuId]/page.tsx`, que têm alterações de 19/11 de outra pessoa. Em `globals.css` e `icons.tsx`, apenas acréscimos.

## Pontos de atenção na revisão

1. **Subpáginas:** em `/app/nfc/menus/x/publicar`, o espaço NFC continua ativo.
2. **Teclado:**
   - o menu do celular fecha com Esc e devolve o foco ao botão que o abriu;
   - o indicador da navegação não rouba o foco.
3. **Movimento reduzido:** o indicador muda de lugar sem deslizar, e a folha do celular aparece sem subir.
4. **Telas de 320 px:** a barra superior não estoura a largura.
5. **Espaço futuro:** Agent e Solutions são anunciados como "em breve" também para leitores de tela.

### Tarefa 1: dados dos espaços

**Arquivos:**
- Criar: `src/app/(cliente)/app/spaces.ts`
- Criar o teste: `tests/app-spaces.test.mjs`

**Interfaces que produz:**
- `type Space = { id: "overview" | "intelligence" | "nfc" | "agent" | "solutions"; label: string; href: string; icon: IconName; soon?: boolean; sections: { href: string; label: string }[] }`
- `spaces: Space[]`
- `activeSpace(pathname: string): Space["id"] | null`

**Passos:**
- [ ] **Teste:** `activeSpace` resolve os casos abaixo; uma rota desconhecida devolve `null`.

  | Rota | Espaço |
  | --- | --- |
  | `/app` | `overview` |
  | `/app/presenca`, `/app/avaliacoes` e `/app/relatorios` | `intelligence` |
  | `/app/nfc/menus/abc/publicar` | `nfc` |
  | `/app/agent` | `agent` |
  | `/app/solutions` | `solutions` |
  | `/app/configuracoes` | `null` |
- [ ] **Implementar:**
  - O `href` de Inteligência é `/app/presenca`.
  - Uma rota pertence a um espaço quando é exatamente o `href` dele ou o `href` de uma das suas seções, ou quando começa com um deles seguido de `/`.
- [ ] **Verificar:** `npm test` passa.

### Tarefa 2: navegação e movimento

**Arquivos:**
- Alterar: `navigation.tsx`, `template.tsx`, `globals.css` (só acréscimos) e `button.tsx`

**Interfaces que consome:** `spaces` e `activeSpace`, da Tarefa 1.

**Comportamento esperado:**
- **Barra superior no desktop** (a partir de `xl`):
  - um link por espaço;
  - um único indicador cobalto, que desliza até o link ativo; a posição é medida com `ResizeObserver` e o deslocamento usa `transform`;
  - o link que está carregando mostra um traço pulsante, com `useLinkStatus`;
  - Agent e Solutions trazem um ponto discreto e o texto "(em breve)" para leitores de tela.
- **Celular** (abaixo de `xl`): o `<dialog>` vira uma folha que sobe do rodapé (keyframe `sheet-up`, 320 ms). Lista os espaços com as seções aninhadas e o selo "Em breve".
- **Menu da conta:**
  - ganha o link Configurações;
  - o painel abre com o keyframe `pop`, de 96% a 100% de escala, com fade, em 160 ms, a partir do canto superior direito.
- **Botões:** a transição passa a incluir `transform`, e o botão encolhe para `active:scale-[0.98]` ao ser clicado.

**Passos:**
- [ ] **Implementar.**
- [ ] **Verificar:** lint e typecheck limpos; inspeção no DevTools em 1440, 1024, 390 e 320 px, e com movimento reduzido.

### Tarefa 3: páginas "em breve" e abas da Inteligência

**Arquivos:**
- Criar:
  - `src/components/ui/future.tsx`
  - `src/app/(cliente)/app/agent/page.tsx`
  - `src/app/(cliente)/app/solutions/page.tsx`
- Alterar:
  - `module-placeholder.tsx`
  - `presenca/page.tsx`, `avaliacoes/page.tsx` e `relatorios/page.tsx`

**Interfaces que produz:**
- `FutureFeature({ title, description, points: string[3], illustration: ReactNode, eyebrow?: string })`, um componente de servidor:
  - tem o `<h1>` da página;
  - mostra o selo "Em breve";
  - exibe a ilustração numa moldura tracejada, com a legenda "Ilustração";
  - não tem formulário.

**Passos:**
- [ ] **Implementar.**
  - As páginas Agent e Solutions chamam `getOrganizationContext()` antes de renderizar, como as demais.
  - Os textos seguem a skill de copywriting:
    - sem promessas de preço ou de prazo;
    - o Agent é "produto independente, com mensalidade";
    - o Solutions traz restaurante e clínica como exemplos.
  - As três páginas de Inteligência ganham `Tabs` com as três seções.
- [ ] **Verificar:**
  - `npm test`, lint e typecheck;
  - a regressão HTTP do `test:dashboard` numa cópia isolada, com as credenciais do resolvedor preservadas;
  - a inspeção no DevTools.
