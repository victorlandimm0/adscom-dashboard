# Etapa 2 (Configurações): plano de implementação

> Pasta: `C:\Projetos\ADSCOM\adscom-dashboard-visual`. Sem commit. Sem backend, sem migration, sem policy nova.

**Objetivo:** substituir o placeholder de Configurações por quatro seções: Empresa, Unidades, Acesso e Cobrança. As três primeiras mostram dados reais em leitura; Cobrança é uma página "em breve".

**Leituras usadas** (cliente da sessão; a RLS existente reaplica o vínculo a cada consulta):

| Tabela | Colunas | Quem pode ler |
| --- | --- | --- |
| `organizations` | `id`, `name`, `created_at` | Membro ou ADMIN |
| `locations` | `id`, `name`, `created_at` | Membro ou ADMIN |
| `organization_members` | o próprio vínculo | Cliente vê só o dele; ADMIN vê todos |
| `nfc_plates` | `location_id`, `status` | Já lida pela lista de placas |

**Sem escrita:** nada é editado pela interface. Toda alteração continua com a equipe ADSCOM, e as páginas dizem isso.

## Restrições

- O título `>Configurações</h1>` de `/app/configuracoes` continua, porque os testes HTTP o verificam.
- A empresa vem sempre de `getOrganizationContext()`. Um id na URL não vale como autorização.
- Leitura que falha mostra um aviso de "indisponível", nunca um número zero.
- O lima aparece só no NFC com placa ativa, que é o que está no ar.

## Tarefas

### Tarefa 1: resumo das unidades (`src/lib/dashboard/settings.ts`)

- **Função:**
  - `summarizeUnits(locations: {id,name,created_at}[], plates: {location_id: string|null, status: string}[])`
  - devolve `{ units: {id,name,createdAt,plates,active}[], unassigned: number, totalPlates: number, activePlates: number }`
- **Testes** (`tests/settings.test.mjs`):
  - cada unidade conta as próprias placas;
  - placa sem unidade entra em `unassigned`;
  - placa de unidade desconhecida também entra em `unassigned`;
  - a ordem das unidades é alfabética, em pt-BR;
  - "ativa" é o status `ACTIVE`.

### Tarefa 2: moldura e seções

- **Moldura** (`configuracoes/settings-frame.tsx`):
  - `PageHeader` com o título "Configurações";
  - `Tabs` com as quatro seções;
  - estado vazio quando nenhuma empresa está selecionada.
- **Empresa** (`/app/configuracoes`): nome, data de cadastro, número de unidades e de placas, o seu acesso, e os produtos do ecossistema. O NFC mostra números reais; o Agent e o Solutions aparecem como "em breve".
- **Unidades** (`/unidades`): lista com as placas e as placas ativas de cada unidade, mais as placas sem unidade.
- **Acesso** (`/acesso`):
  - o seu e-mail, papel e data do vínculo;
  - a explicação de que a lista completa e as alterações de acesso ficam com a ADSCOM;
  - Convites num painel "em breve".
- **Cobrança** (`/cobranca`):
  - painel "em breve" com uma ilustração de faturas fictícias;
  - fatos documentados: o Menu Digital vem incluído na compra da placa, e o Agent é o único produto com mensalidade prevista;
  - nenhum preço.

### Verificação

- `npm test`, lint e typecheck.
- Inspeção no DevTools em 1440 e 390 px.
- Busca das rotas com sessão real.
- A suíte HTTP antiga não é executada.
