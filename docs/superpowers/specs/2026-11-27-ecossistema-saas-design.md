# Ecossistema ADSCOM: mapa de páginas, experiência visual e ordem de construção

Proposta de 27/11/2026, para aprovação. Nada aqui foi implementado.

## 1. Intenção

Fazer o ADSCOM parecer um produto completo, com três produtos (NFC, Agent e Solutions) sob a mesma navegação e a mesma linguagem visual. Os fluxos reais continuam como estão. Os recursos futuros aparecem como demonstrações identificadas.

**Fora do escopo:** backend, banco, migrations, pagamentos, integrações novas, commits, push, deploy, a rota pública `/p/{codigo}` e o trabalho do Codex.

**O que faria esta fase fracassar, mesmo que funcione tecnicamente:**
- uma página futura que pareça funcionar de verdade;
- números simulados sem rótulo;
- uma regressão em fluxos reais (login, empresa, admin, placas, menus, Pix, Wi-Fi);
- movimento que atrapalhe a leitura.

## 2. Inventário atual

Há duas linhas de frontend em paralelo.

- **`main` (pasta `adscom-dashboard`):** tem alterações não commitadas, que incluem Pix, Wi-Fi, identidade do menu e a Inteligência local (Visão geral, Presença, Avaliações e Relatórios com dados simulados).
- **`visual/identidade-guia` (pasta `adscom-dashboard-visual`):** tem os commits V11 e V12. São a navbar em linha única, o diálogo de empresa, a Visão geral por status e a lista paginada de placas. **Não tem** Pix, Wi-Fi, identidade, nem as páginas de Inteligência.

### Rotas existentes

Situação de cada rota:
- **Funcional:** fluxo real, com dados reais.
- **Protótipo:** interface pronta, com dados simulados e rotulados.
- **Placeholder:** página vazia que só reserva a rota.

| Área | Rota | Situação |
| --- | --- | --- |
| Público | `/` (página comercial do ADSCOM NFC) | Funcional |
| Público | `/login` | Funcional |
| Público | `/p/{codigo}`, mais `/imagem`, `/pix` e `/wifi` | Funcional. **Não será tocada** |
| Cliente | `/app` (Visão geral) | `main`: protótipo de inteligência, mais "Disponível agora" (real). Branch visual: status real |
| Cliente | `/app/presenca`, `/app/avaliacoes`, `/app/relatorios` | `main`: protótipo. Branch visual: placeholder |
| Cliente | `/app/nfc` (placas) e `/app/nfc/[plateId]` | Funcional |
| Cliente | `/app/nfc/menus`, editor, `/previa` e `/publicar` | Funcional |
| Cliente | `/app/nfc/pix` e `/app/nfc/wifi` (com página por unidade) | Funcional, só no `main` |
| Cliente | `/app/configuracoes` | Placeholder (5 linhas) |
| Admin | `/admin`, `/admin/empresas` e `/admin/empresas/[id]` | Funcional (inclui ativação e bloqueios NFC) |

### Previsto nos documentos

- **Métricas NFC:** registro de acessos, aberturas e cliques aprovado em P8, com filtros por unidade, placa, menu e botão. Sem coleta ativa. Fonte: `nfc-produto.md` §10.
- **ADSCOM Agent:** produto independente, com mensalidade e WhatsApp. Fonte: `nfc-produto.md` §7.
- **Softwares especializados (Solutions):** restaurante e clínica, ainda conceituais. Fonte: `nfc-produto.md` §7 e §14.
- **Presença e perfil da empresa:** inventário manual e Google Business Profile no futuro. Fonte: `perfil-empresa-presenca.md`.
- **Empresa e unidades:** UX para uma ou várias unidades. Fonte: `modelo-empresa-unidades.md` §15–16.
- **Convites, recuperação de senha e edição de empresas:** não autorizados. Fonte: `plano-mvp.md`.
- **Loja de placas:** não aparece nos documentos como fluxo. Entra só como vitrine de demonstração, sem carrinho nem pagamento.

## 3. Mapa de navegação proposto

Legenda:
- **F** = funcional (existe e não muda de comportamento);
- **P** = protótipo com dados simulados e rotulados;
- **E** = em breve (página que explica o recurso futuro, com ilustração rotulada e sem interação falsa).

### Público

- `/`: página comercial do NFC (F, mantida).
- `/agent`: página do ADSCOM Agent (E).
- `/solutions`: página do ADSCOM Solutions (E).
- `/login` (F).

`/` não muda. Os testes HTTP dependem da marcação dessa página. Uma página central do ecossistema pode vir depois.

### Cliente (`/app`)

**Início** (`/app`)
- Resumo de todos os produtos: o que está ativo e o que precisa de atenção (F, com blocos P rotulados).

**Inteligência local**
- Presença (P), Avaliações (P) e Relatórios (P).

**NFC**
- Placas e detalhe da placa (F).
- Menus, editor, prévia e publicação (F).
- Pix e Wi-Fi (F).
- Métricas (P, baseadas em P8; deixar claro que a coleta não está ativa).
- Loja: vitrine de placas e modelos (E, sem preço e sem compra).

**Agent**, com uma página inicial que apresenta o produto (E). Todas as rotas abaixo são E e mostram ilustrações rotuladas:
- `/app/agent`: visão geral;
- `/app/agent/conversas`;
- `/app/agent/conhecimento` (respostas e horários);
- `/app/agent/configuracao` (tom e canal WhatsApp).

**Solutions**
- `/app/solutions`: catálogo (E).
- `/app/solutions/[segmento]`: restaurante e clínica (E).

**Configurações**
- Empresa: dados reais, somente leitura (F).
- Unidades: lista real de unidades, somente leitura (F).
- Pessoas com acesso: vínculos atuais, somente leitura (F). Os convites aparecem como E.
- Assinaturas e cobrança (E).

### Administração (`/admin`)

- Painel, Empresas e detalhe da empresa (F, só ganham acabamento visual).
- Estoque de placas (E) e Pedidos (E), só se houver aprovação.

### Estrutura da navegação

- **Barra superior:** marca, seletor de empresa e os espaços **Início, Inteligência, NFC, Agent e Solutions**. Agent e Solutions trazem um sinal discreto de "em breve". O menu da conta fica à direita, com Configurações e Sair.
- **Segunda linha contextual:** abas do espaço atual, com um indicador ativo que desliza entre elas. Exemplo no NFC: Placas, Menus, Pix, Wi-Fi, Métricas e Loja.
- **Celular:** a barra superior compacta abre o seletor de espaços numa folha inferior. A segunda linha rola na horizontal, com um esmaecimento nas bordas. Sem barra inferior fixa, que competiria com as barras de ação do editor e dos filtros.

## 4. Experiência visual

### Cor com significado

A paleta continua a aprovada. A mudança é dar a cada cor uma função fixa.

- **Midnight Black (`#030407`):** estrutura, títulos e a ação principal.
- **Soft White (`#F5F5F2`):** fundo. Superfícies de conteúdo em branco puro sobre ele.
- **Electric Cobalt Blue (`#1558C9`):** o que responde ao toque. Links, foco, seleção, o indicador ativo da navegação e a barra de carregamento.
- **Acid Lime (`#D4FF24`):** só para o que está **vivo de verdade**: placa ativa, menu publicado, "no ar". Nunca decoração, nunca em demonstração. Assim o lima vira um sinal que o cliente aprende a ler.

### Funcional, protótipo e em breve

Cada nível tem uma linguagem visual fixa, a mesma em todo o produto.

- **Funcional:** acabamento normal.
- **Protótipo:** selo "Simulado" (o `DataTag` já existente) e uma faixa de uma linha no topo. Os números ficam em tinta normal, para que o layout seja avaliado de verdade.
- **Em breve:** um modelo de página único. Tem título e uma frase sobre o que o recurso fará, uma ilustração da interface marcada como "Ilustração", três pontos sobre o que o recurso resolve e uma chamada "Quero saber quando chegar", que não envia nada (sem formulário falso). As ilustrações ficam numa moldura com borda tracejada, a marca visual do "ainda não existe".

### Tipografia e ritmo

- **Sora:** títulos e números grandes, com espaçamento negativo nos números de destaque.
- **Plus Jakarta Sans:** texto e interface.
- **Escala:** a dos tokens atuais.
- **Ritmo:** cada página tem um único momento grande (um número, um título ou uma ilustração). O resto fica silencioso: menos cartões, mais listas e tabelas bem alinhadas. Os raios de borda seguem a hierarquia: pequeno para controles, médio para cartões, grande só para painéis e folhas.

### Movimento

Os tempos são 120 ms (resposta), 200 ms (estado) e 320 ms (entrada), sempre com a curva `ease-out-soft`. Com `prefers-reduced-motion`, todo movimento vira apenas opacidade.

- **Botões:**
  - o preenchimento azul desliza no hover, como no CTA comercial, aplicado só ao botão principal;
  - ao clicar, o botão encolhe para 98%;
  - o anel de foco cobalto aparece com uma transição;
  - durante uma ação, o rótulo é trocado por um indicador de progresso sem mudar a largura do botão.
- **Cartões clicáveis** (só eles):
  - sobem 1 px;
  - a borda escurece;
  - a seta interna avança.
  - Cartões informativos não se mexem.
- **Navbar:**
  - indicador ativo deslizante;
  - menus e dropdowns abrem a partir da origem, de 96% a 100% de escala, com fade;
  - o seletor de empresa abre como diálogo.
- **Formulários:**
  - o rótulo e a borda mudam no foco;
  - a validação aparece em linha, com ícone e texto (sem tremer o campo);
  - confirmações em aviso discreto com o mesmo verbo do botão ("Publicado", "Salvo").
- **Navegação:** uma barra cobalto fina no topo durante a troca de rota, mais os esqueletos `loading.tsx` que já existem.
- **Gráficos:** as barras e linhas crescem uma vez, ao entrar na tela. Nada se repete sozinho.

### Componentes a consolidar

Componentes existentes em `src/components/ui`:
- `AppShell` (barra superior e segunda linha);
- `PageHeader`, `Tabs` com indicador e `Button` com estados;
- `Metric`, `DataTable` (filtros e busca), `Dialog`/`Sheet` e `Toast`;
- `StatusBadge`, que usa o lima só para "no ar";
- `DataTag`.

Componentes novos:
- `FutureFeature`, o modelo da página "em breve";
- `Stepper`, que padroniza o fluxo editar, revisar e confirmar.

O projeto não usa shadcn (não tem `components.json`). O shadcn e o 21st servem como checklist de auditoria e repertório de referência. Nenhuma dependência nova.

## 5. Ordem de construção

| Etapa | O que entrega | Por quê |
| --- | --- | --- |
| 1 | Fundação: nova navegação, tokens de movimento, barra de carregamento, `FutureFeature` e acabamento dos botões e campos | Todas as páginas que já existem ficam coerentes de uma vez |
| 2 | Configurações: Empresa, Unidades e Pessoas, com dados reais em leitura, mais Cobrança (em breve) | Substitui o último placeholder do cliente |
| 3 | NFC completo: Métricas (protótipo) e Loja (em breve) | Fecha o primeiro produto de ponta a ponta |
| 4 | Agent: visão geral, conversas, conhecimento e configuração (em breve) | Mostra o segundo produto, o da recorrência |
| 5 | Solutions: catálogo e páginas de segmento (em breve) | Completa o ecossistema |
| 6 | Início entre produtos e páginas públicas `/agent` e `/solutions` | Une tudo |
| 7 | Acabamento do Admin e revisão de acessibilidade, celular e movimento | Fecha a fase |

Cada etapa termina com:
- inspeção no Chrome DevTools, no desktop e no celular, incluindo movimento reduzido;
- `npm test`, lint, typecheck e a regressão HTTP.

## 6. Decisões

- **Onde construir (decidido pelo usuário em 27/11/2026):** na pasta visual isolada (`adscom-dashboard-visual`, branch `visual/identidade-guia`). Ela não tem Pix, Wi-Fi nem as páginas de Inteligência, que estão só no `main`; os espaços continuam mostrando o que a branch tem, e a navegação recebe essas páginas quando as linhas forem unidas.
- **Decisões minhas, que você pode corrigir:**
  - O espaço inicial continua se chamando "Visão geral", e não "Início", porque o título da página é testado e o nome deve ser o mesmo na navegação e na página.
  - As abas de cada espaço ficam dentro da página, com o componente `Tabs`, como o NFC já faz com as contagens reais. Assim não há duas fileiras de abas.
  - Configurações fica no menu da conta, que é onde se procura configuração, e continua acessível pela rota.
  - A pasta visual tem alterações de 19/11 que não são minhas (editor de menu, `globals.css` e `icons.tsx`). Não toco no editor; nos dois arquivos compartilhados, só faço acréscimos.
