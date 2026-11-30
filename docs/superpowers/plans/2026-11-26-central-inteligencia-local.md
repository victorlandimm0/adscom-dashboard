# Central de Inteligência Local — plano de implementação

> Execução nativa nesta sessão (autorizada pelo usuário em 26/11/2026). Sem commits: o usuário vetou commit, push, merge e deploy nesta etapa.

**Goal:** substituir o placeholder de `/app/avaliacoes` por uma central com cinco áreas e dados simulados coerentes.

**Architecture:** página de servidor com `?area=` e `?estado=`; dados gerados por PRNG de semente fixa em `src/lib/reviews/demo-data.ts`; métricas por funções puras em `src/lib/reviews/insights.ts`; ilhas de cliente só para gráfico com tooltip, explorador de avaliações e mapa de concorrência.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript estrito, Tailwind 4, SVG próprio (sem biblioteca de gráficos, sem dependência nova).

**Spec:** `docs/superpowers/specs/2026-11-26-central-inteligencia-local-design.md`

## Global Constraints

- Sem APIs do Google, sem banco, sem migrations, sem mudança em autenticação/proxy/permissões, sem dependência nova.
- `<h1 id="page-title">Avaliações</h1>` só com texto (teste HTTP `>Avaliações</h1>`); `getOrganizationContext()` chamado pela página.
- Paleta e tipografia de `globals.css`; lima nunca como texto em fundo claro; `graphite-600` para texto secundário em `paper`.
- Toda área com dado mostra o selo "Simulação"; dados do Google com "Sujeito a contrato Google"; recursos sem implementação com "Conceito".
- Cliques no botão "Avaliar no Google" nunca somados a avaliações nem expressos como taxa de conversão.
- Concorrência nunca descrita como ranking do Google.
- Data de referência fixa: 2026-11-25. Imports entre módulos de `src/lib/reviews` com extensão `.ts` (testes `node --test`).

## Review Focus

- Período sem avaliações (filtro sem resultado) → estado vazio com ação de limpar filtros, nunca média `NaN`.
- Comparação com período anterior zerado → variação percentual omitida (não "Infinity%").
- Meta de nota já atingida → "Meta atingida", sem número negativo de avaliações necessárias.
- Raio de concorrência sem estabelecimentos → mensagem e sugestão de ampliar o raio.
- Celular 375 px → abas roláveis, gráfico legível, sem rolagem horizontal da página.

## Tasks

### Task 1: dados simulados e métricas

**Files:** create `src/lib/reviews/demo-data.ts`, `src/lib/reviews/insights.ts`, `tests/reviews-insights.test.mjs`.

**Produces:** `createDemoDataset(): DemoDataset`; `periodRange`, `reviewsBetween`, `averageRating`, `ratingDistribution`, `comparePeriods`, `pendingReplies`, `reviewBuckets`, `filterReviews`, `sumPerformance`, `plateSummary`, `unitSummary`, `goalProgress`, `competitorsWithin`, `ownCompetitorEntry`, `buildRecommendations`.

Tests: soma da distribuição = total; média coerente com a soma das notas; período anterior zerado → `deltaPct` nulo; pendências = avaliações sem resposta; soma por placa = soma por unidade; meta de nota com avaliações 5★ necessárias calculadas e zero quando atingida; dataset determinístico (duas gerações iguais); recomendações citam valores existentes.

### Task 2: componentes compartilhados

**Files:** create `src/components/ui/simulation.tsx`, `src/components/ui/charts.tsx`; modify `src/components/ui/icons.tsx` (novos ícones) e `src/components/ui/layout.tsx` (`Tabs` com `scrollable?: boolean`, padrão inalterado).

### Task 3: página e áreas

**Files:** rewrite `src/app/(cliente)/app/avaliacoes/page.tsx`; create `loading.tsx`, `error.tsx`, `sections/*.tsx` (overview, reputation, performance, competition, growth, states) e ilhas `trend-chart.tsx`, `review-explorer.tsx`, `competitor-map.tsx`.

### Task 4: validação e documentação

Chrome DevTools em 1440 e 375 px (todas as áreas e estados, console sem erros, sem rolagem horizontal, foco visível); `npm test`, `npm run lint`, `npm run typecheck`; teste HTTP do Dashboard em cópia isolada com `--preserve-resolver-credentials`; atualizar `docs/dashboard.md`.
