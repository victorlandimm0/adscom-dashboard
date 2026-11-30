# Central de Inteligência Local (`/app/avaliacoes`) — design

Aprovado pelo usuário em 26/11/2026, com os refinamentos abaixo. Somente camada de apresentação, com dados simulados.

## Intenção

O empresário cliente da ADSCOM precisa entender em poucos segundos como está a reputação do negócio no Google, o que mudou e o que fazer em seguida. A página substitui o placeholder "Em breve" de Avaliações por uma "Central de Inteligência Local" com cinco áreas: Visão geral, Reputação, Desempenho, Concorrência e Crescimento.

## Metas, não metas e antimetas

- Metas: cada número ajuda a compreender, priorizar ou decidir; coerência matemática entre todos os indicadores; desktop e celular com o mesmo cuidado; estados demonstração, desconectado, carregando, vazio e erro.
- Não metas: APIs do Google, chamadas pagas, persistência, migrations, mudanças em autenticação/permissões, resposta real a avaliações, edição real de metas.
- Antimetas (fracasso mesmo funcionando): número simulado que pareça real; clique em "Avaliar no Google" tratado como avaliação publicada; comparação apresentada como ranking oficial do Google; grade de cards repetitivos; gráfico sem pergunta que ele responda.

## Decisões do usuário

1. Nesta etapa local, a página abre na demonstração com dados simulados, sempre identificada. O estado desconectado continua disponível e será o padrão em produção para quem não conectou o Perfil da Empresa.
2. Server Components por padrão; Client Components pontuais para gráficos interativos, tooltips, filtros e microinterações.
3. Autonomia criativa, com minimalismo e a identidade ADSCOM (tokens de `globals.css`, componentes de `src/components/ui`, sem redefinir a paleta).
4. Dados simulados, conceitos e recursos sujeitos à validação contratual das APIs do Google identificados explicitamente.

## Abordagens consideradas

- A. Uma página com áreas por link (`?area=`) e estado na URL. **Escolhida**: um único ponto de autorização, links compartilháveis, o `<h1>` exigido pelos testes HTTP preservado, sem mudar a navegação principal.
- B. Subrotas (`/app/avaliacoes/reputacao`…): layout comum não recebe `searchParams` (estado da demonstração), cinco páginas repetindo autorização.
- C. Página longa com âncoras: no celular vira rolagem extensa e mistura perguntas diferentes.

## Arquitetura

- `page.tsx` (servidor): `getOrganizationContext()`, lê `area` e `estado`, gera o conjunto simulado (`src/lib/reviews/demo-data.ts`) e calcula o necessário da área ativa (`src/lib/reviews/insights.ts`); passa aos componentes só dados serializáveis.
- Seções por área em `avaliacoes/sections/`; componentes interativos com `"use client"` apenas onde há interação (gráfico com tooltip, filtros da lista, mapa de concorrência, seletor de período).
- Componentes reutilizáveis: `src/components/ui/simulation.tsx` (faixa e selos: Simulação, Conceito, Sujeito a contrato Google) e `src/components/ui/charts.tsx` (variação, barra de distribuição, medidor, minissérie). `Tabs` ganha opção de rolagem horizontal sem mudar o uso atual.
- Estados: `?estado=desconectado|carregando|vazio|erro`; sem parâmetro = demonstração. `loading.tsx` e `error.tsx` reais na rota reaproveitam os mesmos componentes.

## Dados simulados

Gerados por PRNG com semente fixa e data de referência fixa (25/11/2026). Tudo é derivado de registros elementares:

- avaliações individuais (unidade, data, nota, texto opcional, resposta e data da resposta);
- série diária de desempenho por unidade (impressões Pesquisa/Maps, ligações, rotas, cliques no site);
- termos de pesquisa mensais (o Google só entrega mensalmente e com limiar mínimo);
- cliques diários por placa NFC no botão "Avaliar no Google" e aberturas do menu;
- concorrentes fictícios (nome genérico, distância, direção, nota, volume).

Médias, distribuição, comparações por período, pendências, progresso de metas, totais por unidade e por placa vêm das mesmas funções, testadas em `tests/reviews-insights.test.mjs`.

## Regras de texto

- Cliques no botão e avaliações novas aparecem lado a lado, nunca somados nem convertidos em taxa de conversão.
- Concorrência: "Comparação ilustrativa entre estabelecimentos fictícios; não é ranking do Google". O mapa é conceitual (posições ilustrativas).
- Desempenho, avaliações, respostas e termos: "conceito sujeito à validação contratual das APIs do Google".

## Deixado ao implementador

Composição visual de cada área, microcopy, escolha dos marcos no gráfico, regras das recomendações, detalhes de animação (respeitando `prefers-reduced-motion`).

## Revisão aprovada em 26/11/2026: reorganização entre páginas

Após a entrega, o usuário pediu redistribuir a Central: Visão geral como centro de inteligência (resumo executivo, prioridades, evolução, metas, resumo competitivo, resultados NFC), Avaliações só com avaliações do Google (organização funcional inspirada numa referência enviada pelo usuário, com a identidade ADSCOM: estrelas lima no painel preto, filtros rápidos por estrela com contagens, cartões com iniciais e editor de resposta conceitual), Presença com inteligência de mercado local e Relatórios com análises detalhadas. NFC e Configurações intocados. Abordagem "Com o motor e os componentes preservados, cada página é dona do seu dado"; a navegação por `?area=` foi removida e as recomendações passaram a apontar para a página dona (`href`). Detalhes em `docs/dashboard.md`.
