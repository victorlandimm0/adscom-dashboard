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

- Navbar clara (branca, borda fina) com logo, navegação e item ativo sublinhado em azul; empresa atual sempre visível, com troca em `<details>` só quando há mais de uma empresa; menu da conta com "Administração" (somente `isAdmin`, vindo do banco), "Página do ADSCOM NFC" e "Sair".
- A Visão geral (`/app`), Avaliações, Presença e Relatórios exibem a inteligência local com dados simulados e rotulados (ver [dashboard](dashboard.md)); a Visão geral mantém "Disponível agora" (Placas NFC, Menu Digital). Configurações usa `ModulePlaceholder` com `EmptyState` "Em breve".
- Telas de NFC, menus (editor com barra de salvar fixa e prévia em moldura), publicação, login dividido e administração migradas para os tokens e componentes.
- Autorização, Server Actions (`logout`, `selectOrganization`), leituras e tratamento de erros são os mesmos de antes; a mudança é só visual.

Marcação usada pelos testes HTTP (`npm run test:dashboard`) e que não deve mudar sem atualizar os testes: `<h1>` só com texto; elementos com `data-testid` com texto direto (inclusive `<p data-testid="current-organization">` no topo do `<main>`); `<h3 class="font-medium">` e `<h3 class="break-words font-medium">` na administração; `Hoje</dt><dd class="break-all" data-testid="menu-review-current">`; `name="plate_id" value="…"/><button` adjacentes; textos exatos como `>Sair</button>` e `Estado: Preparada`.

Regra do produto refletida no visual: "Avaliar no Google", quando visível, é sempre o primeiro botão do menu e o único em destaque (preto com estrela lima); oculto, continua contando nas 10 vagas. No app, o editor e a prévia dependem de o backend expor o tipo (incremento 08F).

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
- Remover a conta e a empresa de demonstração usadas na homologação do Supabase local.
- Melhorias opcionais: remover exports sem uso se continuarem sem uso; unificar o desenho da estrela, repetido em quatro componentes.
