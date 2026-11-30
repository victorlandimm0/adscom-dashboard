# Identidade visual, página comercial e componentes compartilhados

Frente visual homologada pelo usuário em 15–16/11/2026 (incrementos I0–I6 e versões V1–V9), desenvolvida no worktree `adscom-dashboard-visual` (branch `visual/identidade-guia`, base `5247364`). A frente altera apenas a camada de apresentação: não mudou migrations, policies, RPCs, `src/lib/nfc/*`, autenticação, proxy, dependências nem a página pública `/p/{codigo}` (que mantém HTML próprio e CSP por hash). Auditoria de integração em 16/11/2026: lint, typecheck, `npm test` (84), build, `test:db` (1.242 asserções pgTAP), `test:rls:api` (86) e `test:dashboard` (169) aprovados.

## 1. Princípios

- Preto e branco predominantes, azul como apoio e lima somente em detalhes. Não redefinir a paleta.
- Logo oficial da ADSCOM sempre preservada; o grafismo de degraus é auxiliar.
- Não inventar preço, medidas, contatos, domínios nem funcionalidades. Valores pendentes aparecem sinalizados (pílula tracejada "A definir"); ilustrações usam estabelecimento fictício identificado na legenda.
- Sem carrinho, checkout ou pagamento: a página comercial leva ao contato.
- Uma ação principal por área; o mesmo nome para a mesma ação em toda a página.
- Acessibilidade como requisito: contraste AA, foco visível, alvos de toque de 44 px, navegação por teclado e `prefers-reduced-motion`.

## 2. Tokens (`src/app/globals.css`, `@theme`)

| Token | Valor | Uso |
| --- | --- | --- |
| `ink` (Midnight Black) | `#030407` | ~40%: texto, superfícies escuras, ação principal |
| `paper` (Soft White) | `#F5F5F2` | ~40%: fundo da aplicação e da página |
| `cobalt-500` (Electric Cobalt Blue) | `#1558C9` | ~15%: estados ativos, foco, hover do CTA, grafismos (50–700 só para estados e contraste) |
| `lime` (Acid Lime) | `#D4FF24` | ~5%: pontos e detalhes; nunca texto sobre fundo claro |
| `graphite-50…900` | neutros quentes | bordas, texto secundário |
| `success`, `warning`, `danger` | 50/200/700 | apenas com significado de estado |

- Contraste: `graphite-500` não serve para texto sobre `paper` (3,14:1); usar `graphite-600` (5,94:1) no claro e `graphite-300` (12,57:1) no escuro.
- Tipografia via `next/font` em `src/app/layout.tsx`: Sora (`font-display`, títulos) e Plus Jakarta Sans (`font-body`, texto). Escala `text-display`, `text-h1`, `text-h2`, `text-h3`, `text-body`, `text-aux`, `text-code`. As fontes são baixadas no build, que precisa de acesso à internet.
- Raios `rounded-field`, `rounded-card`, `rounded-panel` (e `rounded-full` para pílulas); sombras somente `shadow-card` e `shadow-overlay`.
- Movimento: `ease-out-soft`; animar apenas `transform`, `opacity` e `box-shadow`. Uma regra global zera animações e transições com `prefers-reduced-motion: reduce`.

## 3. Componentes compartilhados

`src/components/ui/` (Dashboard, administração, login e página comercial):

| Arquivo | Exporta | Observações |
| --- | --- | --- |
| `cx.ts` | `cx`, `focusRing` | `focusRing` inclui `focus-visible:outline-solid`: no Tailwind v4, `outline-none` zera o estilo do contorno e o foco ficava invisível (corrigido na V6) |
| `button.tsx` | `buttonClass`, `Button`, `ButtonLink` | variantes primary, secondary, accent, ghost, danger, inverse, inverse-outline; tamanhos sm, md, lg; `Button` com estado pendente acessível |
| `field.tsx` | `fieldClass`, `labelClass`, `Label`, `FieldHint` | campos de formulário |
| `surface.tsx` | `cardClass`, `panelClass`, `dividerClass`, `Card` | superfícies |
| `status.tsx` | `Badge`, `noticeClass`, `Notice` | avisos com tom de estado |
| `layout.tsx` | `PageHeader`, `Tabs`, `EmptyState` | cabeçalhos, abas (opção `scrollable` para rolar na horizontal em telas estreitas) e estados vazios |
| `icons.tsx` | `Icon` | ícones de traço inline, decorativos (`aria-hidden`) |
| `brand.tsx` | `LogoMark`, `Logo`, `Steps` | logo oficial (`src/assets/brand/adscom-logo.webp`, recorte `inset(1.2% round 24%)` só para esconder a margem clara do arquivo) e grafismo de degraus |
| `nfc.ts` | `plateStatusTone` | tom do selo de estado da placa |
| `simulation.tsx` | `DataTag`, `SimulationBanner` | procedência do dado (Simulação, Conceito, Sujeito a contrato Google) em pílula tracejada; usado na Central de Inteligência Local |
| `charts.tsx` | `Delta`, `StarRating`, `Meter`, `InlineBar` | primitivas de dados sem estado; o texto carrega o valor e a cor só reforça |

`Label`, `FieldHint`, `Notice` e `dividerClass` ainda não são usados; ficam disponíveis para os próximos módulos.

`src/components/marketing/` (somente a página comercial): `site-header.tsx` (cliente), `cta.tsx`, `mockups.tsx`, `ecosystem.tsx`, `how-it-works.tsx`, `menu-update.tsx`, `product-sheet.tsx`, `faq.tsx`, `closing.tsx`. Utilitários em `src/lib/marketing/` (`whatsapp.ts`, `site-url.ts`), com testes em `tests/marketing-*.test.mjs`.

## 4. Dashboard, administração e login

- Navbar clara (branca, borda fina), numa linha de 65 px em todas as larguras, com logo e os espaços Visão geral, Inteligência, NFC, Agent e Solutions (Agent e Solutions com sinal de "em breve"); indicador ativo que desliza até o espaço ativo. Links na barra a partir de 1280 px, só com texto (sem ícones); abaixo disso, menu em `<dialog>` (no celular, folha que sobe do rodapé) com a logo oficial. Empresa atual sempre visível (nome limitado a 144 px, com `title`), com troca de empresa em `<dialog>` (folha inferior no celular, painel ancorado no desktop) só quando há mais de uma empresa. Menu da conta com Configurações, "Administração" (somente `isAdmin`, vindo do banco), "Página do ADSCOM NFC" e "Sair".
- A Visão geral (`/app`) combina o painel de estado (V11, abaixo) com o resumo da inteligência local simulada; Presença, Avaliações e Relatórios são a inteligência local (dados simulados e rotulados; ver [dashboard](dashboard.md)); Configurações tem Empresa, Unidades e Acesso em leitura, com Cobrança e Convites "em breve"; Agent e Solutions usam o modelo de página "em breve" (`src/components/ui/future.tsx`). Os demais módulos usam `ModulePlaceholder` com `EmptyState` "Em breve".
- Telas de NFC, menus (editor com barra de salvar fixa e prévia em moldura), publicação, login dividido e administração migradas para os tokens e componentes.
- Autorização, Server Actions (`logout`, `selectOrganization`), leituras e tratamento de erros são os mesmos de antes; a mudança é só visual.

Marcação usada pelos testes HTTP (`npm run test:dashboard`) e que não deve mudar sem atualizar os testes: `<h1>` só com texto; elementos com `data-testid` com texto direto (inclusive `<p data-testid="current-organization">` no topo do `<main>`); `<h3 class="font-medium">` e `<h3 class="break-words font-medium">` na administração; `Hoje</dt><dd class="break-all" data-testid="menu-review-current">`; `name="plate_id" value="…"/><button` adjacentes; textos exatos como `>Sair</button>` e `Estado: Preparada`.

Regra do produto refletida no visual: "Avaliar no Google", quando visível, é sempre o primeiro botão do menu e o único em destaque (preto com estrela lima); oculto, continua contando nas 10 vagas. No app, o editor e a prévia dependem de o backend expor o tipo (incremento 08F).

### Visão geral — V11 (homologada em 18/11/2026)

Direção A, "Painel de estado", em `/app`. Mudou a apresentação do shell e da Visão geral. Permissões, Server Actions (`logout`, `selectOrganization`) e RLS não mudaram, e não há escrita nova: a Visão geral só lê.

- **Estado e próxima ação:** `src/lib/dashboard/overview.ts` é uma função pura, com 10 testes em `tests/dashboard-overview.test.mjs`. A faixa editorial no topo mostra **uma** ação contextual, e essa ação nunca publica nada.
- **Cartões Menu Digital, Placas e Destinos:** contagens reais, com as mesmas leituras (RLS) das telas de NFC. Um menu com publicação anterior e rascunho diferente aparece como "Alterações pendentes". "Nunca publicados" fica separado, porque não equivale a "Rascunhos". Abaixo dos cartões, os próximos produtos e, só para ADMIN, a barra da administração. Carregamento com `Suspense` e esqueleto.
- **Ação principal com hover azul:** `fillActionClass` e `FillLayer` em `button.tsx`, a mesma microinteração do CTA homologado da página comercial. Só animam transform e cor, e a regra global de `prefers-reduced-motion` zera as transições.
- **Sem empresa selecionada:** o aviso "Selecione uma empresa…" saiu do `template.tsx`. A Visão geral orienta a escolha, e `/app/nfc` mostra o próprio aviso.
- **Medições na homologação:** sem rolagem lateral em 375, 768, 1024, 1280, 1440 e 1536 px (antes havia 51 px a mais em 1536); cabeçalho de 65 px; nenhuma falha de contraste AA; nenhum alvo menor que 44 px.
- **Testes:** com a V11, `test:dashboard` passou com 169 PASS. Depois disso ela continua coberta, junto com a V12, pela validação de 177 PASS.

### Lista de placas NFC — V12, incremento 1 (homologado em 17/11/2026)

Direção A, "Lista operacional", para `/app/nfc`. Mudou a apresentação e a forma de ler a lista; não mudou banco, RLS, Server Actions, permissões nem a página da placa.

- **Leitura no servidor:** parâmetros GET `estado` (`todas`, `ativas`, `preparadas`, `inativas`), `destino=sem`, `q` (até 64 caracteres) e `pagina`, validados em `src/lib/nfc/plate-list-params.ts` (7 testes). Valores inválidos voltam ao padrão. `status` continua reservado ao feedback (`?status=unavailable`).
- **Consulta:** `src/lib/nfc/plate-list-query.ts`, com o cliente da sessão (RLS). Busca 25 placas por página, em ordem `created_at, id`. Uma página além da última mostra a última (o PostgREST recusa intervalo além do fim). As contagens usam `head`, e "Todas" é a soma dos três estados. A busca cobre só o código público (com escape de `_` e `%`, caracteres restritos ao alfabeto do código) e o nome da unidade da própria empresa.
- **"Sem destino"** significa `current_configuration_id` nulo: nenhuma publicação. Placa ativa sem destino recebe destaque com ícone e texto, não só cor. Bloqueios de segurança não são lidos nem exibidos ao cliente.
- **Layout:** tabela semântica (`caption`, `th scope`) a partir de 1024 px, com larguras fixas de coluna; abaixo disso, linhas empilhadas (código e estado na primeira linha, unidade e destino em largura total). Filtros e busca ficam lado a lado a partir de 1280 px; abaixo disso, os filtros rolam na horizontal. Abas Placas e Menus com contadores e 44 px.
- **Estados:** vazio ("Nenhuma placa por enquanto", com link para preparar o Menu Digital), filtros sem resultado (com "Limpar filtros"), erro de leitura e esqueleto de carregamento (`motion-safe`).
- **Medições na homologação:** sem rolagem lateral em 375, 768, 1024, 1280, 1440 e 1536 px; nenhum alvo menor que 44 px; contraste mínimo de 5,94:1; foco visível de 2 px; ordem de tabulação abas → filtros → busca → linhas → paginação. Com 5.000 placas numa empresa (`EXPLAIN ANALYZE` como `authenticated`, transação desfeita), cada consulta levou de 0,5 a 3,1 ms; nenhum índice novo foi criado.
- **Testes:** `scripts/test-nfc-plate-list-http.mjs`, dentro de `test:dashboard`, com 30 placas na empresa A e 2 na B, limpeza em `finally` e conferência de que dados fora das empresas de teste ficam intactos. Validação final: `test:dashboard` 173 PASS e 101 testes unitários.
- **Marcação usada pelos testes:** cada código público da empresa no HTML da página correspondente, `href="/app/nfc/<id>"`, `data-testid="plate-code"` e `plate-destination`, `Menu Digital — <nome>`, a URL direta completa (truncada só visualmente, com `title`), o texto "Mostrando X–Y de Z placas" e contadores no formato `Rótulo<span…>N<`. A lista do cliente não pode conter "bloque" nem "Ativar placa".

### Página da placa NFC — V12, incremento 2 (homologado em 17/11/2026)

Área B da direção A, em `/app/nfc/[plateId]`. Mudou só a apresentação: dados, Server Actions (`reviewPlateDestination`, `publishPlateDestination`, `reviewPlateMenu`, `confirmPlateMenu`), revisões, chaves de idempotência, concorrência, RLS e mensagens de feedback continuam iguais.

- **Cabeçalho:** "Placa <código>" em fonte mono, para não confundir `l`, `I` e `1` ou `O` e `0` (opção `titleClassName` do `PageHeader`); estado e unidade logo abaixo. Não há mais rótulo em caixa alta acima do título.
- **Cartão único "Destino da placa":** primeiro o que está publicado agora ("Link direto" ou "Menu Digital", com a data e a versão); depois, a escolha do próximo destino. Em placa não ativa, o CLIENTE vê só o aviso de ativação dentro do cartão.
- **Alternância "Menu Digital | Link direto":** dois rádios nativos (`name="destination-mode"`), num grupo com a legenda "Como a placa abre". Os dois painéis (`destination-panel-menu` e `destination-panel-direct`) ficam sempre no HTML, e o não escolhido é ocultado só com CSS (`:has()`). Sem `:has()`, os dois aparecem.
  - Tab entra no rádio marcado, as setas trocam o painel, e o painel oculto sai da navegação por teclado e dos leitores de tela.
- **Painel inicial:** decidido no servidor por `src/lib/nfc/plate-destination-mode.ts` (4 testes). Prioridade:
  1. o fluxo que acabou de falhar (erro ou revisão vencida);
  2. o destino publicado na placa;
  3. sem destino, Menu Digital só se existir menu publicado; um menu só em rascunho não conta.
- **Após erro de link:** o painel "Link direto" continua aberto, o valor recusado volta ao campo, e o campo recebe `aria-invalid="true"` e `aria-describedby` apontando para a mensagem.
- **Revisões:** comparação "Hoje → Após confirmar", com a lista de efeitos e a caixa de confirmação de 44 px; os textos e a ordem do fluxo não mudaram.
- **ADMIN:** o bloco "Equipe ADSCOM" (`admin-plate-note`) leva a `/admin/empresas/{empresa}`, onde ficam ativação, reativação e bloqueios. Só aparece com `isAdmin` vindo do banco, sem nenhuma ação nova.
- **Compartilhado:** o link "Voltar" do `PageHeader` passou a ter 44 px de altura (vale também para o editor e a publicação de menus).
- **Medições na homologação:** sem rolagem lateral em 375, 768, 1024, 1280, 1440 e 1536 px; nenhum alvo menor que 44 px; contraste mínimo de 5,83:1; foco visível de 2 px.
- **Testes:** `scripts/test-nfc-plate-page-http.mjs`, dentro de `test:dashboard`, cobre o painel inicial, o estado depois de erros, as permissões e o bloco do ADMIN. Fixtures com prefixo "V12P" são limpas em `finally`, com a conferência de que os dados fora das empresas de teste ficam intactos. Validação final: `test:dashboard` 177 PASS e 105 testes unitários.
- **Marcação usada pelos testes, além dos `data-testid` já existentes da página:** os rádios `name="destination-mode"` com `value="menu"` ou `value="direct"` e o atributo `checked` no rádio inicial, os dois painéis no HTML, a legenda "Como a placa abre", o texto `>Link direto<` no destino publicado, e `aria-invalid="true"` no campo depois de um link inválido.

### Editor do Menu Digital — V12, incremento 3 (mockup homologado em 18/11/2026; 3.1 implementado e aguardando homologação)

**Status:** o mockup tem homologação **visual**. Cada subincremento (3.1 a 3.4) depende de autorização própria; só o 3.1 foi autorizado e implementado. O mockup é um HTML independente, mantido fora do repositório nas notas da sessão, com capturas de referência em 1440 e 375 px.

**Histórico de decisões:**
1. Auditoria do editor atual: os problemas que valem para o editor são os itens 3, 4, 5 e 9 da auditoria da V12 (alvos de 40 px, ação de publicar em azul, rótulo em caixa alta e prévia no fim da tela no celular).
2. Direção A, "Bancada com prévia viva": editor à esquerda e prévia à direita. As direções B (edição sobre a prévia) e C (etapas) foram descartadas.
3. Acabamento D2, "folha única": uma superfície com seções separadas por linha fina, como o cartão único da página da placa. O D3 (cartões separados) foi descartado.
4. Três refinamentos aprovados:
   - abaixo da prévia, um único bloco com a situação e "Para publicar";
   - linha recolhida sem número, com o ícone do tipo como sinal principal e subir/descer discretos, mantendo 44 px e os nomes acessíveis;
   - identidade sem a legenda estreita; a explicação da inicial foi para a ajuda do nome.
5. Identidade antes de Botões no desktop e no celular.

**O que o mockup homologado define:**
- Estados com o vocabulário da V11 ("Publicado", "Alterações pendentes", "Nunca publicado") e mais "Alterações não salvas".
- A ação principal muda conforme o estado: "Salvar rascunho" ou "Revisar e publicar".
- Botões em linhas recolhíveis, com tipo, título, endereço, visibilidade, ordem e remoção dentro da linha aberta.
- No celular, barra fixa com Prévia e Salvar.
- A prévia é fiel à página pública **atual**.

**Fora do escopo:**
- tipos de botão além de Site, Agendamento e Cardápio (08F);
- logo própria (08E);
- mudança visual de `/p/{codigo}`;
- Pix Inteligente e Wi-Fi Inteligente. Eles são extras opcionais por unidade, fora das 10 vagas, com posicionamento ainda pendente. A folha empilha seções independentes, então eles poderão entrar como seção própria sem alterar a lista de botões.

**Propostas do mockup que ainda dependem de decisão:**
- prévia em tempo real (3.2);
- desfazer ao remover e anúncio da nova posição ao reordenar (3.3);
- comparação visual na revisão (3.4);
- foco no primeiro erro e aviso ao sair com alterações não salvas (3.1; implementados, ver abaixo).

#### Incremento 3.1 — estrutura e hierarquia (implementado em 19/11/2026; aguarda homologação, sem commit)

Somente apresentação e comportamento no navegador. Banco, migrations, Server Actions, salvamento (`base_revision`), publicação e `/p/{codigo}` ficaram inalterados.

- **Arquivos:**
  - `menu-editor.tsx`, reescrito em folha única: Identidade, depois Botões, depois o bloco único de situação abaixo da prévia;
  - `page.tsx`, que agora só monta os dados;
  - `src/lib/nfc/menu-editor-ui.ts`, novo, com selos, ids dos campos, primeiro erro, contadores e filtro de navegação interna;
  - ícones novos em `icons.tsx`;
  - `scroll-padding-bottom` para a barra fixa do celular em `globals.css`.
- **Contadores:** `fieldCounter` usa as mesmas funções do servidor (`prepareMenuText`, `menuTextLength`, `isMenuText`), com NFC, pontos de código e remoção das pontas. `tests/nfc-menu-editor-ui.test.mjs` compara o resultado com `parseEditorPayload` em amostras de Unicode e espaços.
- **Prévia:** continua mostrando só o rascunho salvo. Com alterações não salvas, o bloco de situação mostra apenas o aviso "Suas alterações não salvas ainda não aparecem aqui. Salve para atualizar."; sem elas, a frase geral do bloco é "Alterações ainda não salvas não aparecem aqui.".
- **D3, erros:** com JavaScript, o foco vai para o primeiro campo inválido e a linha do botão abre. Sem JavaScript, o servidor devolve o resumo `#editor-errors` com links para os campos, `aria-invalid`, a linha aberta e o texto digitado preservado.
- **D4, aviso ao sair:** o que é protegido e o que não é foi medido no Chrome.

  | Forma de navegação | Comportamento |
  | --- | --- |
  | Links internos (menu, abas, "Voltar para os menus") | Abrem o diálogo "Sair sem salvar?", com o foco em "Continuar editando" |
  | Troca de empresa e Sair (formulários fora do editor) | Abrem o diálogo; a empresa não muda |
  | Recarregar, fechar a aba, digitar outro endereço | Aviso nativo do navegador (`beforeunload`) |
  | Voltar para uma página carregada por completo | Aviso nativo do navegador (`beforeunload`) |
  | Voltar para uma entrada criada por navegação interna do Next | **Sai sem aviso.** É uma limitação aceita, porque proteger esse caso exigiria manipular o histórico |
  | Navegação programática de outros componentes (`router.push`) | Não é interceptada; hoje nenhuma acontece nesta tela |
  | Salvar, links com `data-editor-guard="skip"` e Ctrl/Cmd+clique | Não perguntam |

- **Sem JavaScript (D6):** é a limitação que já existia. O campo `content` sai do servidor com o estado inicial, então edições sem JavaScript não são enviadas. O 3.1 não piora isso.
- **Testes:**
  - `scripts/test-nfc-menu-editor-ui-http.mjs`, dentro de `test:dashboard`, com fixtures "V12E" limpas em `finally`;
  - os testes do editor 08D.1 continuam passando sem mudança.
- **Auditoria no navegador:** feita em 375, 768, 1024, 1280, 1440 e 1536 px. Não houve rolagem lateral, alvo menor que 44 px nem texto com contraste abaixo de AA, e a ordem Identidade → Botões se manteve. Teclado: as setas trocam o tema e o tipo, e o foco fica visível.
- **Divergências do mockup:**
  - "Salvar rascunho" fica habilitado mesmo sem alterações;
  - as abas Placas/Menus continuam na tela;
  - o `h1` mostra o nome **salvo**;
  - a hora do último salvamento não aparece;
  - no celular, "Revisar" fica dentro do bloco de situação;
  - nome vazio não é erro no rascunho, só impede publicar;
  - no celular, o rótulo "Site / Link" quebra em duas linhas no seletor de tipo.

## 5. Página comercial `/`

Pública, sem autenticação. `src/app/page.tsx` lê a sessão apenas para trocar o rótulo "Entrar" (`/login`) por "Ir para o painel" (`/app`); falha de leitura é tratada como visitante. `/login` e `/app` continuam com suas próprias verificações.

| Versão | Seção | Decisão homologada |
| --- | --- | --- |
| V8 | Navbar | "Linha editorial": altura fixa de 65 px, sombra sutil ao rolar, seção ativa com linha azul fina (`aria-current="location"`), hover com sublinhado cinza, links de seção a partir de 1280 px e menu `<dialog>` abaixo disso. Em 375 px: só símbolo, CTA e botão de menu |
| V1 | Hero | "Palco claro": título "Um toque abre o seu negócio inteiro.", placa e celular ilustrativos (`ProductStage`, decorativo com legenda), benefícios |
| V2 | Ecossistema | "Menu no centro": placa → Menu Digital ← painel, desenhos em traço, versão compacta abaixo de 1024 px |
| V3 | Como funciona | Trilho horizontal com responsável por etapa (ADSCOM, Você, Você, Seu cliente); 2×2 no tablet; vertical no celular |
| V4 | Menu Digital | "A mesma placa, uma nova versão": demonstração estática da publicação e lista dos seis recursos |
| V5 | O que você recebe | Ficha em três grupos (Na placa, No digital, Condições); medidas e preço "A definir"; sem mensalidade |
| V6 | Perguntas frequentes | Acordeão nativo (`details name="faq"`), primeira resposta aberta |
| V7 | Encerramento | Chamada final `#contato` e rodapé no mesmo bloco preto, com CNPJ 69.956.230/0001-25 |
| V9 | Ajustes | CTA unificado, ícones, metadados de compartilhamento e trava de rolagem do menu |

- CTA principal: `QueroMinhaPlaca` (`src/components/marketing/cta.tsx`), "Quero minha placa NFC", pílula preta com preenchimento azul deslizante no hover e seta diagonal, sem lima. Usado na navbar (tamanho `md`), no menu mobile e no Hero (tamanho `lg`, 52 px de altura). Destino `#contato` enquanto o WhatsApp não estiver configurado; o CTA secundário do Hero é "Ver como funciona".
- Menu mobile: `<dialog>` modal; Esc, botão fechar e clique no fundo fecham e devolvem o foco ao botão; Tab circula dentro do menu. Enquanto aberto, a página não rola (`overflow: hidden` no documento, com compensação da barra de rolagem); fechar preserva a posição, e escolher uma âncora (seções ou CTA) fecha o menu e navega.
- Contato (`ClosingCta`): com `ADSCOM_WHATSAPP_NUMBER` válido, botão "Falar no WhatsApp" (nova aba, `noopener noreferrer`); sem número, a pílula "Canal de contato a definir", sem link.
- Ícones (V9): `src/app/favicon.ico` (16/32/48), `icon.png` (192) e `apple-icon.png` (180, opaco), gerados da logo oficial com o mesmo recorte. Valem para toda a aplicação; `/p/{codigo}` é um Route Handler sem layout e não é afetada.
- Compartilhamento (V9): `public/og/adscom-nfc.png` (1200×630, aprovada em 16/11/2026). `generateMetadata` em `page.tsx` publica título, descrição, Open Graph (`pt_BR`) e Twitter Card; imagem, `og:url` e canônica só com `ADSCOM_SITE_URL` válido (`src/lib/marketing/site-url.ts`). `themeColor` branco (igual à navbar) apenas nesta página. O Dashboard mantém seus metadados.
- Medições da auditoria V9: sem falhas de contraste AA, sem alvos menores que 44 px, sem rolagem horizontal, CLS 0, títulos h1 → h2 → h3, cerca de 144 KB de JavaScript e 52 KB de fontes.

## 6. Configuração (somente servidor)

| Variável | Formato | Sem valor |
| --- | --- | --- |
| `ADSCOM_WHATSAPP_NUMBER` | só dígitos: 55 + DDD + 9 + 8 dígitos | "Canal de contato a definir", nenhum link criado |
| `ADSCOM_SITE_URL` | origem HTTPS, sem caminho, consulta ou credenciais (HTTP só para `localhost`) | sem imagem de compartilhamento, `og:url`, canônica e cartão grande do Twitter |

Nunca usar prefixo `NEXT_PUBLIC_`, nem versionar valores reais. Ambas estão em `.env.example` com valor vazio.

## 7. Pendências

- Domínio definitivo: definir e configurar `ADSCOM_SITE_URL`; até lá, links compartilhados saem sem imagem. `robots.txt` e `sitemap` também dependem do domínio.
- WhatsApp comercial: definir e configurar `ADSCOM_WHATSAPP_NUMBER`; até lá, o contato da página não tem canal.
- Teste em iPhone real da trava de rolagem do menu mobile (validada apenas no Chrome).
- Medidas e preço da placa ainda "A definir".
- Menu público do NFC (`/p/{codigo}`): direção visual aprovada em 19/11/2026 (variante B Premium Cinematográfico, mockup v4c) e decisões de capa e foto de perfil registradas em [nfc-produto.md](nfc-produto.md#identidade-visual-do-menu-capa-e-foto-de-perfil). Implementação, limites numéricos e conformidade dos ícones oficiais de plataformas pendentes.
- Remover a conta e a empresa de demonstração usadas na homologação do Supabase local (Etapa D, ainda não autorizada).
- Integração das duas frentes: V11 e V12 e as Etapas 1 a 4 do ecossistema foram mescladas no `main` em 30/11/2026 (sem push). Do V12 inc. 3.1, a experiência do editor do Menu Digital (selos, foco no primeiro erro, contadores, aviso de saída) NÃO foi integrada, porque o editor do `main` (identidade, Pix, Wi-Fi) a substituiu. `src/lib/nfc/menu-editor-ui.ts` e `tests/nfc-menu-editor-ui.test.mjs` ficam como base para portar; `scripts/test-nfc-menu-editor-ui-http.mjs` não está na suíte HTTP.
- Página da placa: a nota pública do menu ("destinos bloqueados são omitidos a cada acesso") continua visível ao CLIENTE em placa com menu. O texto é exigido por um teste existente; revisar o vocabulário exige decidir antes.

### Refinamentos visuais futuros da lista de placas (não implementados)

- No celular, a rolagem horizontal dos filtros corta "Inativas" e "Sem destino" na borda. Avaliar um indicador de rolagem ou a quebra em duas linhas.
- O destino "Menu Digital — nome" na lista só foi verificado pelos testes HTTP, não em captura. Revisar visualmente quando houver menu publicado associado a placas.
- URL direta longa: hoje é truncada com `title`. Avaliar mostrar só o domínio, com a URL completa na página da placa.
- Nome amigável da placa: exige coluna nova, permissões e fluxo do ADMIN; fica fora da camada visual.
- Busca por destino ou pelo nome do menu: não incluída; exige definir as regras antes.
- Com dezenas de milhares de placas por empresa, medir de novo e avaliar o índice `(organization_id, status, created_at, id)` por migration.
- Seis abas do NFC em telas de 320 px: a lista rola na horizontal (`Tabs scrollable`); conferir no navegador.
- Melhorias opcionais: remover exports sem uso se continuarem sem uso; unificar o desenho da estrela, repetido em quatro componentes.
