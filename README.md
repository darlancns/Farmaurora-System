# Farmaurora CRM

CRM interno da equipe Farmaurora. Cobre quatro áreas:

- **Prestações de Contas** — lança os dados de cada alvará, calcula automaticamente o valor da
  nota e o imposto, gera o Word de prestação (editando o `.docx` real da empresa) e copia a
  mensagem de resumo para a contabilidade / WhatsApp.
- **Follow-Up (Processos)** — acompanhamento dos processos de importação, agrupados por
  consultor, com timeline de atualizações, filtros e alerta de prazo de fornecedor.
- **Pagamentos** — controle de pagamentos ao banco (lançamentos em moeda + cotação de câmbio
  entre XP / Rendimento / Intex) e a despachantes / transportadoras (grupos de pagamento por
  paciente, com recibo exportável em imagem).
- **Configurações → Contas** — gestão das contas da equipe e dos cargos (RBAC).

Construído em **Nuxt 4 + Vue 3 + Tailwind v4 + TypeScript**, seguindo as convenções do
`CLAUDE.md` (imports explícitos — sem auto-import; camadas UI → composables → API).

---

## Como funciona

- **Frontend (Vue/Nuxt/Tailwind)** — páginas em `app/pages/`, componentes em `app/components/`,
  toda a lógica de dados nos composables `app/composables/use*.ts`. Sem auto-import: cada
  arquivo importa o que usa.

- **Backend (Nitro/Node, dentro do próprio Nuxt)** — API REST em `server/api/`. A persistência
  dos dados de negócio (Pacientes, Processos, Pagamentos) é feita em **tabelas Postgres do
  projeto Supabase**, acessadas **só no server com a service role key** (`server/utils/
  supabaseServerClient.ts` → `createSupabaseAdminClient`). **Não há RLS** nessas tabelas: todo o
  controle de acesso vive na camada de API — `server/middleware/auth.ts` (sessão + cargo) mais a
  política central em `shared/utils/rbac.ts`. O middleware **nega por padrão** qualquer rota
  `/api/**` que não esteja mapeada para uma seção (única exceção: `/api/auth/*`).

- **Autenticação** — Supabase Auth (e-mail + senha). Cada conta tem um cargo
  (`consultor` / `socio` / `operacional` / `administrador`) em `app_metadata`, **gravável só
  server-side** com a service role key — o client não consegue se auto-promover. Não existe
  cadastro público: um administrador cria as contas em **/configuracoes**. O client descobre o
  próprio cargo por `GET /api/auth/me` (nunca decodificando o JWT localmente).

- **Geração do Word** — acontece **no navegador**, com `docxtemplater` + `pizzip` (e
  `docxtemplater-image-module-free` para embutir os anexos como imagem) sobre o `.docx` real em
  `public/templates/`. Não precisa de LibreOffice nem de serviço externo. A empresa Farmaurora
  usa dois modelos: `template_farmaurora_completo.docx` quando há despesa de despachante e/ou
  transporte (`isFarmauroraModeloCompleto`), e `template_farmaurora.docx` caso contrário.

- **Exportar recibo (Pagamentos)** — `html-to-image` gera um PNG de um cartão montado fora da
  tela; tenta colar na área de transferência e, se não der, baixa o arquivo. 100% client-side.

---

## Cálculo da nota e do imposto

Implementado em `app/utils/calculations.ts`. **Regra de negócio já confirmada e revisada 3× com
o responsável — não reinterpretar nem alterar sem confirmação** (ver o comentário no topo do
arquivo, que registra o histórico das revisões).

Transcrição exata do que está implementado hoje:

- **Critério de "nota cheia"** (`isNotaCheia`):

  ```
  se alvara <= 0            → nunca é cheia
  senão, é cheia quando:    (custoImportacao + despesaTotal + transporteTotal) / alvara < 0.5
  ```

- **Valor da nota** (`calculateValorNota`):

  ```
  quando É cheia:      valorNota = alvara
  quando NÃO é cheia:  valorNota = alvara - custoImportacao - despesaTotal - transporteTotal
  ```

- **Imposto** (`calculateImposto`), nos dois casos:

  ```
  imposto = valorNota * taxaImposto[empresa]
  taxaImposto:  FARMAURORA = 0,16   ·   MAINZFARMA = 0,135   (shared/constants/empresas.ts)
  ```

- Campos derivados expostos por `withComputedFields`: `valorNota`, `imposto`,
  `taxaImposto`, `valorTotal` (= `alvara`) e `isNotaCheia`.

---

## Papéis e permissões (RBAC)

Política única em `shared/utils/rbac.ts`, aplicada **tanto no server** (autorização da API, por
seção + método) **quanto no client** (guarda de rota + visibilidade da UI). Esconder um botão
nunca é a única proteção — a API rejeita a operação de qualquer forma (401 sem sessão, 403 sem
permissão).

| Área | `consultor` | `socio` | `operacional` | `administrador` |
|---|---|---|---|---|
| Prestações / Pacientes (`/prestacao`) | — | leitura | — | leitura + escrita |
| Follow-Up / Processos (`/processos`) | leitura, **só os próprios** | leitura (tudo) | leitura + escrita | leitura + escrita |
| Pagamentos (`/pagamentos`) | — | leitura | leitura + escrita | leitura + escrita |
| Compras (`/compras`, `/api/compras/**`) | — | **só leitura** | leitura + escrita | leitura + escrita |
| Configurações / Contas (`/configuracoes`, `/api/admin/**`) | — | — | — | leitura + escrita |

Detalhes:

- **Compras** também obedece ao mapa de permissões por página da conta (sócio e operacional): conta sem mapa segue a tabela acima;
  conta com mapa gravado e sem a chave `compras` fica em `nenhum` até o administrador liberar na tela de Contas.
- **`consultor` é *row-scoped*** — só enxerga Processos cujo `consultor` bate com o
  `consultorNome` gravado no seu `app_metadata`. O filtro é aplicado **na query da API**
  (`server/api/processos/index.get.ts` e `[id].get.ts` respondem 404 para processo de outro),
  não só na UI. Sem `consultorNome` definido — ou com um nome que não existe no **Cadastro de
  consultores** (a fonte única de consultores: Contas, Follow-Up, Prestação e DIR leem dele) —, não vê nada.
- **Rota de entrada por cargo** (`defaultRouteForRole`): todos os cargos caem em `/processos`;
  `"/"` redireciona pra lá.
- **Rede de segurança de migração**: uma conta sem `app_metadata.role` definido, cujo e-mail
  esteja em `NUXT_ADMIN_EMAILS`, é tratada como `administrador` (para não travar a conta antes
  de os metadados serem gravados).
- **Trava anti-lockout**: não é possível excluir nem demover a **única** conta `administrador`
  restante (`server/api/admin/users/[id].delete.ts` e `[id].patch.ts`).

---

## Onde cada dado vive

| Dado | Local |
|---|---|
| Autenticação e cargos (`role`, `consultorNome`) | Supabase Auth (`app_metadata`) |
| Pacientes / Prestações | Supabase Postgres — tabela `prestacao_pacientes` |
| Processos / Follow-Up | Supabase Postgres — tabela `follow_up` |
| Pagamentos (lotes de banco, lançamentos, grupos) | Supabase Postgres — `pagamento_lotes_banco`, `pagamento_lancamentos_banco`, `pagamento_grupos` |
| Chave PIX por despachante / transportadora | Lida dos Cadastros (`chave_pix` em `cadastro_despachantes` e `cadastro_transportadoras`), só leitura em Pagamentos; quem edita é o administrador, em Configurações → Cadastros. A tabela antiga `pagamento_pix_chaves` não é mais lida (a remover na etapa 3) |
| Cadastros (Configurações → Cadastros) | Supabase Postgres — `cadastro_fornecedores`, `cadastro_despachantes`, `cadastro_transportadoras`, `cadastro_cias_aereas`, `cadastro_consultores`, `cadastro_temperaturas` e `cadastro_medicamentos`; todos leem a API, só o administrador escreve; remover é desativar (não há exclusão). O medicamento tem nome em MAIÚSCULAS (renomeável pelo administrador, sem propagação) e a temperatura é cópia do nome de uma temperatura **ativa**; o nome da temperatura não muda. A tela desenha as linhas só com a seção aberta, 50 por vez ("Mostrar mais") |
| Compras (`/compras`) | Supabase Postgres — `compras` (UMA compra por fornecedor, com `numero_ordens` de 1 a 10 e a `moeda`: cada compra é em USD, EUR ou JPY), `compra_itens` (os medicamentos) e `pre_cadastro_medicamentos` (pedidos de cadastro de medicamento novo); ver "Compras" abaixo |
| Anexos de paciente (invoice, câmbio, despachante, transporte, serviço) | **Supabase Storage** — bucket privado `attachments`, `<patientId>/<slot>.png` (ver "Anexos de prestação") |

### Compras

- **Modelo:** UMA compra por fornecedor. "Ordens" é só um número (`numeroOrdens`, 1 a 10); não há ordens como registros, PO na compra,
  checklist nem status rascunho/pronta: a compra é **ativa** ou **cancelada**. O vendedor virou **Consultor** (a DIR e os Cadastros de
  consultores continuam com `vendedor`). A numeração é por mês de Brasília ("Compra 05 - Novembro/2026").
- **Tela:** a lista do mês (esquerda), o **formulário único** (meio: uma linha por tópico, na ordem do resumo, sem seções) e o
  **resumo ao vivo** (direita). O resumo tem dois modos (`shared/utils/compraResumo.ts`): "modelo" (todos os rótulos, vazio = traço, é o que a
  tela mostra) e "cópia" (o texto do WhatsApp, o que "Copiar resumo" copia). O formulário salva sozinho (debounce de 800 ms, com versão para
  detectar conflito: 409). Nada de "salvo às": só aparece algo quando há falha de salvamento ou conflito.
- **Medicamento:** um texto só (nome com a apresentação), com sugestões do Cadastro. O vínculo com o Cadastro continua enquanto o texto começa
  com o nome do Cadastro (com limite de palavra); fora do Cadastro, o pedido de pré-cadastro é sempre explícito (botão "Pedir cadastro",
  exige temperatura).
- **Envio e DIR:** envio, cia aérea (por modal), brand e empresa usam as mesmas constantes do Follow-Up (`shared/constants/processos.ts`).
  "Encaminhar para a DIR" fica visível e **desabilitado** ("Em breve: depende da migração da DIR").
- **Testes:** `tests/unit/comprasBlocosOrdem.spec.ts` garante que a ordem das linhas do formulário é a do resumo;
  `tests/unit/comprasArquitetura.spec.ts` garante que o código da tela antiga não volta. Os e2e estão em `tests/e2e/` e **não foram executados**.

Todo acesso ao Postgres é feito com a **service role key** (sem RLS) — ver seção "Como
funciona". `data/*.json` e `public/uploads/` (resíduo local de antes do Storage) estão no
`.gitignore` — contêm dados reais de pacientes e CPF/CNPJ.

---

## Rodando localmente

Pré-requisitos: **Node.js 22.19+** (ou 24.11+, ou ≥ 26) — requisito do Nuxt 4.5 — e **npm**.
(A máquina de desenvolvimento atual usa Node v24.)

```bash
npm install                 # roda "nuxt prepare" no postinstall
cp .env.example .env        # e preencha as chaves do Supabase (ver .env.example)
npm run dev                 # http://localhost:3000
```

Sem um `.env` válido (URL + anon key do Supabase), só a tela de **/login** fica acessível — o
resto redireciona para lá.

### Testes

```bash
npm run test:unit          # vitest — unitários (rbac, prazo de fornecedor, formatação de
                           # valores, PIX store, validação de status de item de pagamento)
npm run test:e2e           # Playwright, contra um dev server PRÓPRIO (porta 3100). SÓ no Supabase
                           # local: lê o `.env.e2e` (nunca o `.env`) e aborta se a URL não for
                           # loopback. Os specs criam e APAGAM dados — alguns esvaziam tabelas inteiras
npm run e2e:setup-users    # cria/atualiza as 4 contas de teste no Supabase LOCAL e grava E2E_* no
                           # `.env.e2e` (senhas nunca impressas). Idempotente; --rotate troca as senhas
ALLOW_REAL_DB=1 npm run test:integration
                           # smoke tests em Node puro CONTRA O SUPABASE REAL do .env (criam e apagam
                           # registros com id de prefixo TESTE_). Sem ALLOW_REAL_DB=1 saem antes de
                           # qualquer conexão
```

> **O `.env` aponta para produção.** Nunca rode e2e, smoke ou migração contra ele sem ter
> certeza. A suíte e2e **nunca lê o `.env`**: o `playwright.config.ts` carrega só o `.env.e2e`
> (ou o arquivo de `E2E_ENV_FILE`), põe o conteúdo no ambiente do processo e repassa o mesmo
> ambiente ao dev server. A URL e a service key dos specs vêm de um helper único
> (`tests/e2e/_guards/supabaseEnv.ts`, que confere a guarda sobre a MESMA URL que devolve) — antes,
> a guarda olhava o ambiente enquanto cada spec lia URL e chave do `.env`, e bastava exportar uma
> URL local no shell para a guarda passar com os specs agindo na produção.
>
> **Rodar a e2e (Supabase local):**
> 1. `supabase start` (Docker) e `supabase status -o env` para ver a URL e as chaves.
> 2. `cp .env.e2e.example .env.e2e` e preencher `NUXT_PUBLIC_SUPABASE_URL` (loopback),
>    `NUXT_PUBLIC_SUPABASE_ANON_KEY` e `NUXT_SUPABASE_SERVICE_ROLE_KEY`. O `.env.e2e` é ignorado pelo git.
> 3. `npm run e2e:setup-users` — cria admin, operacional, sócio e consultor (`app_metadata` no mesmo
>    formato do app), grava o consultor da conta em `cadastro_consultores` e escreve as `E2E_*` no `.env.e2e`.
> 4. `npx playwright test`. Sem `.env.e2e`, sem chave ou com URL não local, a config lança e nada sobe.
>
> Os specs de Cadastros precisam das migrations `*_cadastros.sql`, `*_cadastros_transportadoras_pix.sql`, `*_cadastro_consultores.sql` e
> `*_cadastro_temperaturas_medicamentos.sql` no Supabase local (as duas últimas só espelham o que já está em produção).
>
> O Supabase local precisa do schema da produção. Hoje `supabase/migrations/` só versiona parte das
> tabelas (ver "RLS versionado" em Pendências) — gerar o baseline é uma etapa à parte.

### Datas e fuso

"Hoje" é a **data de Brasília** (`America/Sao_Paulo`), no servidor (Vercel roda em UTC) e no
navegador: `shared/utils/dataBrasilia.ts` (`hojeBrasilia`, `dataBrasiliaDe`, `parseDataISO`,
`formatarDataBR`, `ehDataFutura`, `somarDiasISO`…), via `Intl` com `timeZone`, sem depender do fuso
da máquina. Datas civis circulam como `"YYYY-MM-DD"` e a aritmética é de calendário (nunca
`new Date("YYYY-MM-DD")`, que lê em UTC). Usado em: data do lote do Banco, data do grupo de
Despachante/Transportadora (calculada quando o modal abre), validação "pagamento não pode ser
posterior a hoje" (cliente e servidor), exibição de datas de pagamento, nome/data das fotos de
exportação e contagem de dias dos alertas de fornecedor. Timestamps (`created_at`, `pago_em`)
continuam sendo instantes UTC. Os testes de data rodam iguais com `TZ=UTC`,
`TZ=America/Sao_Paulo` e `TZ=Pacific/Honolulu`.

---

## Build de produção

```bash
npm run build
node .output/server/index.mjs
```

Por padrão sobe na porta 3000 (`PORT=8080 node .output/server/index.mjs` para mudar).

### Deploy

**Produção roda na Vercel** (`app.farmaurora.com.br`): funções serverless, **sem disco
gravável e sem estado entre requisições**. Por isso nada de negócio pode depender de arquivo
local — pacientes, processos, pagamentos, chaves PIX e anexos ficam no Supabase (Postgres e
Storage).

O mesmo build também roda como servidor Node standalone (`npm run build` →
`node .output/server/index.mjs`) em qualquer host que rode Node, mas esse não é o deploy de
produção.

**Variáveis de ambiente exigidas** (Vercel → Settings → Environment Variables; modelo em
`.env.example`):

| Variável | Onde é lida | Observação |
|---|---|---|
| `NUXT_PUBLIC_SUPABASE_URL` | server **e** browser | URL do projeto (pública por natureza) |
| `NUXT_PUBLIC_SUPABASE_ANON_KEY` | server **e** browser | chave anon (login e envio de anexo com signed URL) |
| `NUXT_SUPABASE_SERVICE_ROLE_KEY` | **só server** | sem prefixo público; gera as signed URLs de anexo e acessa o Postgres. Nunca vai pro bundle |
| `NUXT_ADMIN_EMAILS` | só server | e-mails com fallback de administrador |
| `NUXT_PUBLIC_DIR_HABILITADA` | server **e** browser | **opcional**; `true` liga a DIR. Sem ela (padrão) a DIR fica desligada: some do menu, `/dir` redireciona, `/api/dir*` responde 404 |

O código de anexos não exige nenhuma variável além dessas quatro.

### Anexos de prestação (Supabase Storage)

- **Bucket privado** `attachments`, um PNG por slot: `<patientId>/<slotKey>.png`, máx. 20 MB.
  Criado pela migration `supabase/migrations/20261021000000_attachments_bucket.sql`, que
  também define as policies de RLS (cargos `socio` e `administrador`, espelhando a seção
  `patients` de `shared/utils/rbac.ts`; um teste Vitest falha se divergirem). **A migration é
  aplicada manualmente** (Supabase → SQL Editor).
- **Envio** (o arquivo não passa pela função da Vercel, então não há o limite de ~4,5 MB):
  `POST /api/attachments/upload-url` gera a signed upload URL com a service role → o browser
  sobe o PNG direto ao Storage → `POST /api/attachments` confere que o arquivo chegou e só
  então marca o slot em `attached_slots`. Se o upload falhar, o banco não muda.
- **Leitura** (preview no formulário e geração do Word): `GET /api/attachments/signed-urls`
  devolve links assinados de curta duração (5 min no preview, renovados automaticamente; 60 s
  no Word). Nada é público.
- **Exclusão**: remover um anexo desmarca o slot e apaga o arquivo; excluir uma prestação
  apaga a linha e, depois, a pasta no Storage (falha do Storage só vai pro log do servidor,
  nunca trava a exclusão).
- **Word**: slot nunca anexado → placeholder (`anexo_pendente.png`); slot marcado como anexado
  cujo arquivo não carrega → o Word **não** é gerado e o erro cita o slot.

---

## Trocando o template `.docx`

Os modelos ficam em `public/templates/`. Hoje o repositório tem:

- `template_farmaurora.docx` — prestação Farmaurora simples (sem despachante/transporte).
- `template_farmaurora_completo.docx` — prestação Farmaurora com seções de despachante,
  transporte e anexos.

Os placeholders (marcadores `{...}`) usados pelo `app/composables/useDocxGenerator.ts` são, no
modelo simples: `{paciente}`, `{descricao_compra}`, `{remessas}`, `{remessa_label}`,
`{valor_compra}`, `{valor_nota}`, `{taxa_imposto}`, `{imposto}`, `{valor_total}`, mais a lista
`{#remessasList}…{/remessasList}` com as imagens `{%anexo_invoice}` / `{%anexo_cambio}` e
`{%anexo_servico}`. O modelo completo adiciona `{despesa}`, `{transporte}`, os qualificadores
`{despachante_qualifier}` / `{transporte_qualifier}` e as listas `{#despachanteList}` /
`{#transporteList}` com `{%anexo_despachante}` / `{%anexo_transporte}`.

Para substituir um modelo: abrir o `.docx` no Word/Google Docs, trocar os valores de exemplo
pelos marcadores acima, salvar por cima do arquivo em `public/templates/`. Nenhum código muda.

> **Nota:** MainzFarma existe como empresa só em Processos (Follow-Up) — Pagamentos opera apenas
> com a Farmaurora — e **por design não gera prestação de contas** — a tela de Prestações trabalha só com Farmaurora. Por isso não há
> `template_mainzfarma.docx` no repositório; isso é esperado, não uma lacuna.

---

## Estrutura do projeto

```
app/
├─ assets/css/main.css                # Tailwind v4 + tokens de design
├─ app.vue                            # escolhe o layout (blank em /login, default no resto)
├─ app.config.ts                      # (vazio hoje)
├─ error.vue                          # página de erro global
├─ layouts/
│  ├─ BlankLayout.vue                 # /login — sem sidebar
│  └─ DefaultLayout.vue               # sidebar + área de conteúdo + toasts
├─ middleware/
│  ├─ auth.global.ts                  # guarda de sessão (client-side; redireciona p/ /login)
│  └─ authz.global.ts                 # guarda de cargo (redireciona quem abre área fora do papel)
├─ pages/
│  ├─ login.vue                       # login (e-mail + senha, Supabase Auth)
│  ├─ prestacao.vue                   # Prestações de Contas (form + tabela + Word + WhatsApp)
│  ├─ processos.vue                   # Follow-Up (grupos por consultor, filtros, abas, sino)
│  ├─ pagamentos.vue                  # Pagamentos (abas Banco / Cotação / Despachante / Transporte)
│  └─ configuracoes.vue               # Configurações → aba Contas (admin only)
├─ components/
│  ├─ AppSelect.vue                   # <select> customizado e acessível
│  ├─ ConfirmDialog.vue               # modal genérico de confirmação
│  ├─ ToastNotice.vue                 # renderiza o toast global
│  ├─ SidebarNav.vue                  # menu lateral (links filtrados por cargo)
│  ├─ LogoutButton.vue
│  ├─ prestacao/
│  │  ├─ PatientForm.vue              # formulário de lançamento de paciente
│  │  ├─ PatientTable.vue / PatientRow.vue
│  │  ├─ MonthFilterBar.vue           # filtro por mês
│  │  └─ AttachmentsModal.vue         # anexar invoice / câmbio / despachante / transporte / serviço
│  ├─ processos/
│  │  ├─ ProcessoGroupList.vue        # lista agrupada por consultor
│  │  ├─ ProcessoDeliveredList.vue    # aba "Entregues"
│  │  ├─ ProcessoRow.vue / ProcessoDetail.vue   # linha + detalhe (timeline de atualizações)
│  │  ├─ ProcessoFormModal.vue        # criar / editar processo
│  │  └─ NotificacaoFornecedorBell.vue# sino de alerta de prazo de fornecedor
│  ├─ pagamentos/
│  │  ├─ BancoTab.vue / LancamentoBancoCard.vue / NovoLancamentoBancoModal.vue
│  │  ├─ CotacaoTab.vue / CotacaoBancoCard.vue
│  │  ├─ GrupoPagamentoTab.vue / GrupoPagamentoCard.vue
│  │  ├─ NovoGrupoPagamentoModal.vue / EditarItemGrupoModal.vue
│  │  └─ GrupoPagamentoExportCard.vue / LoteBancoExportCard.vue   # cartões só p/ virar imagem
│  └─ configuracoes/
│     ├─ ContasTab.vue                # tabela de contas + ações
│     └─ ContaFormModal.vue           # criar / editar conta
├─ composables/
│  ├─ useAuth.ts                      # sessão + cargo no client (fonte: /api/auth/me)
│  ├─ useContas.ts                    # CRUD de contas de equipe (/api/admin/users)
│  ├─ usePatients.ts                  # lista/CRUD de pacientes + computedPatients (cálculos)
│  ├─ useProcessos.ts                 # lista/CRUD de processos
│  ├─ usePagamentos.ts                # estado e ações de todas as abas de Pagamentos
│  ├─ useAttachments.ts               # upload de anexos de paciente
│  ├─ useDocxGenerator.ts             # gera o .docx de prestação no browser
│  ├─ useExportarImagem.ts            # gera PNG de um elemento (html-to-image)
│  ├─ useWhatsappShare.ts             # monta e copia a mensagem de resumo
│  └─ useToast.ts
└─ utils/                             # helpers puros (calculations.ts = regra de negócio da nota)

shared/                               # compartilhado entre client e server (alias #shared)
├─ types/                             # Patient.ts, processo.ts, Pagamento.ts, auth.ts
├─ constants/                         # empresas, processos, pagamentos, roles, cadastros (os consultores vêm do Cadastro)
└─ utils/                             # rbac.ts (política de acesso), attachments.ts, dataBrasilia.ts (hoje/datas em Brasília)

server/
├─ api/
│  ├─ auth/me.get.ts                  # identidade + cargo resolvido
│  ├─ admin/users*                    # CRUD de contas (admin only) + reset-password + anti-lockout
│  ├─ patients/                       # index.get / index.post / [id].put / [id].delete
│  ├─ attachments/                    # upload-url.post / index.post (confirma) / index.delete / signed-urls.get   (seção RBAC: patients)
│  ├─ processos/                      # index.get (filtra por consultor) / index.post / [id].(get|patch|delete)
│  └─ pagamentos/                     # banco, cotacao, despachante(-pix), transportadora(-pix),
│                                     #   .../[id]/item.(patch|delete), .../[id]/pagar.patch
├─ middleware/auth.ts                 # sessão + RBAC por seção/método; nega rota /api não mapeada
└─ utils/
   ├─ supabaseServerClient.ts         # createSupabaseServerClient (sessão) / createSupabaseAdminClient (service role)
   ├─ authUser.ts                     # resolve cargo do app_metadata; parseRoleInput; countAdmins
   ├─ patientsStore.ts / processosStore.ts / pagamentosStore.ts   # acesso às tabelas Postgres
   ├─ pagamentosPixStore.ts           # chaves PIX (arquivo local)
   ├─ patientValidation.ts / processoValidation.ts / pagamentoValidation.ts
   └─ attachmentStorage.ts            # bucket de anexos: signed URLs, exists, remoção (service role)

public/
├─ templates/                         # template_farmaurora.docx, template_farmaurora_completo.docx
└─ images/                            # logo, placeholder de anexo pendente


supabase/
└─ migrations/                        # SQL versionado (bucket de anexos + RLS) — aplicado manualmente

scripts/
└─ integration/                       # smoke tests contra o Supabase real (npm run test:integration)

tests/
├─ unit/                              # vitest
└─ e2e/                               # Playwright (+ _aposentados/ = specs antigos, não varridos)
```

---

## Próximos passos sugeridos

Baseado no estado atual do código:

- **RLS no Supabase** — as tabelas de negócio não têm Row Level Security; o acesso é controlado
  só na camada de API. Avaliar policies de RLS como defesa em profundidade (mesmo com a API
  usando service role).
- **Anexos antigos** — as 48 prestações anteriores à migração para o Storage têm `attached_slots`
  preenchido, mas os arquivos nunca existiram no Storage (só na VPS antiga, se ainda existirem).
  Decidir entre migrar os arquivos ou limpar os slots.
- **Cobertura de testes** — geração do `.docx`, ciclo de cotação de câmbio (`montarCotacao` /
  `calcularTotalReais`) e cálculo de nota cheia (`calculations.ts`) não têm teste automatizado.
- **E2E de RBAC em CI** — as suítes `tests/e2e/rbac.spec.ts` e `configuracoes.spec.ts` só rodam
  com as env vars `E2E_*` (contas de teste no Supabase local, criadas por
  `npm run e2e:setup-users`); hoje não há pipeline que suba o Supabase local e as forneça.
- **Anexar automaticamente os arquivos de invoice/câmbio/nota de serviço** — hoje o upload é
  manual pelo `AttachmentsModal`; confirmado como objetivo futuro, ainda não implementado.
- **NFS-e (Focus NFe)** e **importar dados do Google Sheets** — ambas seguem no radar; nenhum
  código para elas ainda hoje (decisões pendentes: certificado A1 da Farmaurora para NFS-e;
  arquitetura de service account read-only para o Sheets).
