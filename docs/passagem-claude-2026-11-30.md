# Passagem do projeto ADSCOM para o Claude (30/11/2026)

A partir de 30/11/2026, o Claude é responsável por **todo o desenvolvimento e o planejamento** do ADSCOM. O Codex não é mais usado para programar. O planejamento, que era feito no ChatGPT, também passa para o Claude.

## 1. Onde está o projeto (máquina local, Windows)

| Pasta | Branch | O que tem |
| --- | --- | --- |
| `C:\Projetos\ADSCOM\adscom-dashboard` | `main` | **Painel principal.** Último commit: `a5290d2`. Tem dezenas de arquivos alterados **sem commit** (trabalho antes feito pelo Codex): Pix por unidade (08F.2), Wi-Fi por unidade (08F.3), identidade do menu (foto, capa, cor), botão Avaliar no Google (08F.1), direção "Chegada" do menu público, editor de menus atualizado, migrations até `20261125000100`. Tem também a 1ª versão da Central de Inteligência (Avaliações, Presença, Relatórios, Visão geral com dados simulados). |
| `C:\Projetos\ADSCOM\adscom-dashboard-visual` | `visual/identidade-guia` | **Frente visual isolada.** Commits V11 e V12, mais alterações sem commit das Etapas 1 a 4 do ecossistema (lista abaixo). **Não tem** Pix, Wi-Fi, a identidade do menu nem o editor atualizado. O editor de menus desta pasta quebra com o banco local atual, que é mais novo que o código dela. |

**Servidores locais** (o banco Supabase local é o mesmo para todos):

| Porta | O que roda |
| --- | --- |
| 3000 | `next dev` da pasta `main` |
| 3003 | `next dev` da pasta visual |
| 3001 e 3002 | `next start` com uma compilação ANTIGA do `main`. **Ignorar.** |

O Supabase local roda no Docker Desktop: se o computador reiniciar, ligue o Docker e rode `npm run db:start`. **Nunca resetar o banco.**

## 2. O que foi feito na pasta visual (Etapas do ecossistema, 27/11/2026)

O desenho geral está em `docs/superpowers/specs/2026-11-27-ecossistema-saas-design.md`, na pasta `main`. Os planos estão em `docs/superpowers/plans/2026-11-27-ecossistema-etapa-*.md`.

- **Etapa 1: navegação por espaços.**
  - Espaços na barra superior: Visão geral, Inteligência, NFC, Agent e Solutions. Indicador que desliza até o espaço ativo e menu do celular em folha que sobe do rodapé.
  - Configurações vai para o menu da conta.
  - Arquivos: `src/lib/dashboard/spaces.ts`, `navigation.tsx` e `template.tsx`.
  - Páginas "em breve" de Agent e Solutions, com `src/components/ui/future.tsx`.
  - Tokens de movimento (`pop`, `sheet-up`, `fade-in`, `link-pending`, `grow-x`, `grow-y`, `reveal`, `rise`) e estrelas douradas (`--color-star*`).
- **Etapa 2: Configurações.**
  - Empresa, Unidades e Acesso, com dados reais em leitura e sob RLS.
  - Cobrança e Convites como "em breve".
- **Etapa 3: NFC completo.**
  - Métricas (`/app/nfc/metricas`): contagens reais mais acessos e cliques simulados. Os dados simulados vêm do MESMO dataset da Inteligência, o "Café Exemplo", em `src/lib/nfc/demo-metrics.ts`.
  - Loja (aba nova do NFC).
  - As páginas de Inteligência foram trazidas do `main` e refinadas: comparativo de concorrência com mapa de proximidade e ordenação, Evolução histórica com marcadores numerados das placas e seletor compartilhado `src/components/ui/segmented.tsx`.
- **Etapa 4: protótipo navegável da Loja NFC** (`/app/nfc/loja`).
  - Catálogo, detalhe do modelo, resumo da compra com frete simulado por CEP, Meus pedidos e detalhe do pedido.
  - O estado fica só no `sessionStorage`: nada vai ao banco e nada é cobrado.
  - Arquivos: `src/lib/nfc/store/pricing.ts` e `catalog.ts`, mais os testes `tests/nfc-store-*.test.mjs`.

Checagens da pasta visual: lint e typecheck limpos, 154 testes unitários passando. A suíte HTTP antiga da pasta visual **não deve rodar**: ela apaga a senha do resolvedor NFC no banco compartilhado.

## 3. Política comercial da Loja (aprovada fora do repositório)

- Três modelos padronizados. Os nomes, as imagens, o material e as medidas **ainda não estão confirmados**: não invente.
- Preço-base de cada modelo: R$ 147,98 (atualizado em 01/12/2026; antes, R$ 139,98). A 1ª placa do pedido sempre custa o preço-base.
- De 2 a 4 placas no pedido, cada adicional tem 10% de desconto (R$ 133,18). De 5 a 20 placas, **todas** as adicionais têm 20% de desconto (R$ 118,38), inclusive as anteriores. Fonte única: `src/lib/nfc/store/pricing.ts` (preço-base e percentuais; os centavos são derivados). A página comercial exibe o mesmo valor.
- A faixa considera o total do pedido, somando os três modelos. O arredondamento é feito por placa.
- Máximo de 20 placas por pedido. Acima disso, atendimento especial pelo WhatsApp, com as mesmas condições.
- Os valores não incluem frete. A placa inclui o Menu Digital Inteligente, sem mensalidade.
- **Planejado, não construído:** pagamento por Pix ou cartão; alternativa pelo WhatsApp, com link válido por 24 horas; frete por CEP antes do pagamento; preparação e postagem em 2 a 3 dias úteis, separadas do transporte; estoque por modelo; Meus pedidos unificado.
- A unidade escolhida na compra é só uma indicação. Ela nunca associa a placa à unidade automaticamente.

## 4. Próximo passo recomendado: unificar as duas pastas num painel só

1. **Ponto de segurança:** criar um commit, ou uma branch ou tag de backup, do estado atual do `main` e da branch visual.
2. **Mesclar** `visual/identidade-guia` no `main`:
   - navegação, páginas de Inteligência, componentes de interface e Loja: fica a versão visual;
   - editor de menus, Pix, Wi-Fi, banco e scripts de teste: fica a versão do `main`;
   - as abas do NFC passam a ser Placas, Menus, Pix, Wi-Fi, Métricas e Loja;
   - pontos de conflito: navegação, Visão geral, páginas de Inteligência, `globals.css`, `icons.tsx` e `layout.tsx` (Tabs).
3. **Testar:** `npm test`, lint, typecheck, pgTAP e a suíte HTTP do `main`, com `node scripts/test-rls-api.mjs --dashboard --preserve-resolver-credentials`, numa cópia isolada.
4. **Servidor único** na porta 3000. Desligar as portas 3001, 3002 e 3003 e aposentar a pasta visual **só depois** de a suíte completa passar no `main` mesclado.
5. **Atualizar o AGENTS.md:** tirar as referências ao Codex e à frente visual separada.

## 5. Regras que continuam valendo

Estão no `AGENTS.md`: multiempresa com RLS, nada de `service_role` em consultas comuns e dados simulados sempre identificados. Além delas:
- **Sem autorização explícita do usuário, não fazer:**
  - commit, push, merge ou deploy;
  - migrations no remoto;
  - qualquer escrita em produção.
- **Supabase de produção** (`nsovxlvnecapembisdbv`): somente leitura.
- **Banco local:**
  - nunca resetar;
  - não apagar a fixture de homologação nem as credenciais do resolvedor;
  - usuários de teste temporários são permitidos, desde que removidos no fim.

## 6. Atualização: unificação feita (30/11/2026)

O passo 4 foi executado no `main` (merge `1faf822`), com backup em tags (`backup/pre-unificacao-main`, `backup/pre-unificacao-visual`) e uma cópia do código em `C:\Projetos\ADSCOM\_backup-pre-unificacao-2026-11-30\`. Nada foi enviado ao GitHub: o `main` local está bem à frente de `origin/main`.

**Resolução:** versão visual para a Visão geral, a Inteligência, `globals.css` e `icons.tsx`; versão do `main` para o editor de menus (a UX do V12 inc. 3.1 ficou de fora; `menu-editor-ui.ts` e seu teste unitário ficam como base para portar); mesclados à mão `Tabs` (`fill`, `count` e `scrollable`), `NfcTabs` com seis abas, `spaces.ts` com Pix e Wi-Fi, a suíte HTTP e os docs.

**Verificado em cópia isolada (sem Supabase):** `tsc --noEmit` sem erros, ESLint sem avisos, 266 testes unitários aprovados. `next typegen` e `next build` não rodam fora do Windows (binário nativo), então os tipos de rota gerados não foram checados.

**Validado na máquina Windows (30/11/2026), com o Supabase local e o dev server parado:**
- `npm run test:db`: 25 arquivos, 1907 asserções, PASS (igual ao registro anterior ao merge).
- `npm run test:dashboard -- --preserve-resolver-credentials`: todos os cenários PASS, incluindo as seis rotas do shell, a lista paginada de placas e a página da placa. A primeira execução falhou só no teste da página da placa (commit `b6edb97` o adaptou: exigia a empresa A sem menus e publicava sem foto de perfil); a segunda passou inteira.

**Ainda por fazer:**
1. `npm run build` (também restaura o build com a configuração habitual depois do `test:dashboard`).
2. Inspeção no navegador, no desktop e no celular a 320 px: as seis abas do NFC, a navegação por espaços, a Visão geral, Pix, Wi-Fi e o editor de menus. Os testes HTTP não substituem essa conferência.

**Depois do build e da inspeção:** encerrar os servidores das portas 3001, 3002 e 3003 (a 3000 fica com o `main`), remover o worktree da pasta visual (`git worktree remove`) e reavaliar se o editor do V12 inc. 3.1 deve ser portado.

**Pendências de decisão:** `public/demo/bento-v6` e `.claude/` seguem sem commit (capturas de tela, `launch.json` e a demo); push e backup remoto; os planos das Etapas 3 e 4 do ecossistema não foram escritos.

