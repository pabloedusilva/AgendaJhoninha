# Agenda Jhoninha

Sistema de agendamentos da barbearia **Jhoninha do Corte**: app público para o
cliente agendar e painel privado para o administrador gerenciar agenda,
serviços, equipe, horários e bloqueios.

## Estrutura do repositório

```
AgendaJhoninha/
├── backend/                 API Node.js (Express + PostgreSQL/Supabase)
│   ├── src/
│   │   ├── config/          variáveis de ambiente validadas
│   │   ├── database/        conexão e migrations SQL versionadas
│   │   ├── middlewares/     segurança, autenticação e erros
│   │   ├── modulos/         regras de negócio por domínio
│   │   ├── rotas/           rotas públicas e do administrador
│   │   └── utilitarios/     datas/timezone e erros
│   ├── scripts/             migrar e seed inicial
│   └── testes/              testes automatizados (node:test)
├── frontend/
│   ├── app/                 app público do cliente (React + Vite)
│   └── admin/dashboard/     painel do administrador (React + Vite)
└── render.yaml              os três serviços do Render
```

## Como funciona

- **Cliente** escolhe barbeiro, serviço, dia e horário. Os horários vêm da
  API já considerando funcionamento, duração do serviço, bloqueios,
  agendamentos existentes e antecedência mínima de 30 minutos.
- **Sem duplicidade**: além da validação na API, o banco tem uma constraint
  de exclusão que recusa dois agendamentos ativos sobrepostos para o mesmo
  barbeiro, mesmo com requisições simultâneas.
- **Timezone**: o banco guarda instantes em UTC (`timestamptz`) e toda a
  operação usa `America/Sao_Paulo`, com conversão num único módulo.
- **Admin**: login com senha em hash bcrypt, access token JWT de 15 minutos
  e refresh token em cookie `httpOnly` com rotação. Todas as rotas
  `/api/admin/*` exigem autenticação; as públicas são somente leitura do
  catálogo/disponibilidade e criação/cancelamento do próprio agendamento.

## Desenvolvimento local

Pré-requisitos: Node.js 20+ e um PostgreSQL (local ou Supabase).

```bash
# 1. Backend
cd backend
cp .env.example .env        # preencha DATABASE_URL e JWT_SECRET
npm install
npm run migrar              # cria as tabelas
ADMIN_USUARIO=jhoninha ADMIN_SENHA='senha-inicial' npm run seed
npm run dev                 # API em http://localhost:3000

# 2. App do cliente (outro terminal)
cd frontend/app
cp .env.example .env        # VITE_API_URL=http://localhost:3000
npm install
npm run dev                 # http://localhost:5173

# 3. Painel admin (outro terminal)
cd frontend/admin/dashboard
cp .env.example .env        # VITE_API_URL=http://localhost:3000
npm install
npm run dev                 # http://localhost:5175
```

Testes do backend: `cd backend && npm test`.

## Deploy no Render (serviços separados)

O arquivo `render.yaml` na raiz descreve os três serviços. Criando um
**Blueprint** a partir dele, o Render monta tudo; depois é só preencher as
variáveis marcadas como manuais:

| Serviço | Variável | Valor |
| --- | --- | --- |
| `agenda-jhoninha-api` | `DATABASE_URL` | connection string do **pooler** do Supabase (modo transaction, porta 6543) |
| `agenda-jhoninha-api` | `DATABASE_POOL_MAX` | conexões do pool (padrão `5`; não aumente sem necessidade) |
| `agenda-jhoninha-api` | `DATABASE_TIMEOUT_MS` | teto de duração de uma consulta em ms (padrão `10000`) |
| `agenda-jhoninha-api` | `CORS_ORIGENS` | URLs do app e do admin, separadas por vírgula |
| `agenda-jhoninha-api` | `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | chaves das notificações push (ver abaixo) |
| `agenda-jhoninha-app` | `VITE_API_URL` | URL pública da API, sem barra no final |
| `agenda-jhoninha-admin` | `VITE_API_URL` | URL pública da API, sem barra no final |

Antes do primeiro uso em produção, rode uma vez contra o banco do Supabase
(da sua máquina ou do shell do Render):

```bash
cd backend
DATABASE_URL='...' JWT_SECRET='...' npm run migrar
DATABASE_URL='...' JWT_SECRET='...' ADMIN_USUARIO=jhoninha ADMIN_SENHA='...' npm run seed
```

## Desempenho do banco de dados

Para o banco não sobrecarregar com muitas requisições ao mesmo tempo:

- **Pool enxuto** (5 conexões reutilizadas, timeouts em todas as
  camadas): rajadas aguardam na fila do pool em vez de abrir conexões
  novas e estourar o limite do Supabase. Use sempre a connection
  string do **pooler em modo transaction (porta 6543)**, não a conexão
  direta.
- **Cache com coalescência** na API e nos frontends: catálogo, perfil
  e funcionamento por 60s, disponibilidade por 5s, estatísticas por
  30s; requisições simultâneas idênticas viram uma única consulta, e
  toda escrita invalida o cache afetado na hora.
- **Consultas enxutas**: disponibilidade em 1 consulta (antes 4),
  estatísticas só do mês em diante, índices dedicados na migration
  `002_indices_desempenho.sql` (aplicada pelo mesmo `npm run migrar`).
- Banco saturado responde **503 com `Retry-After`** em vez de erro
  genérico, para o cliente aguardar em vez de repetir na hora.

Depois do primeiro login, **troque a senha inicial do administrador** no
painel e rotacione qualquer senha que já tenha sido compartilhada fora do
cofre de variáveis do Render/Supabase.

## Notificações push (Web Push)

Cliente e administrador podem ativar notificações no aparelho:

- **Cliente** (em Meus Agendamentos): confirmação do agendamento e aviso
  se o barbeiro cancelar, remarcar/reativar ou marcar falta.
- **Administrador** (em Minha Conta): aviso na hora quando um cliente
  agenda ou cancela, abrindo direto nos detalhes do agendamento.

Para ativar em produção:

1. Gere o par de chaves VAPID uma única vez:
   `npx web-push generate-vapid-keys`
2. Configure no serviço da API no Render: `VAPID_PUBLIC_KEY`,
   `VAPID_PRIVATE_KEY` (segredo, nunca vai para o Git) e
   `VAPID_SUBJECT` (ex.: `mailto:contato@seudominio.com.br`).
3. Rode `npm run migrar` para aplicar a migration
   `003_inscricoes_push.sql` (idempotente).
4. No celular, abra o app/painel, ative as notificações e permita no
   navegador. No iPhone/iPad é preciso **instalar o app na tela
   inicial** (iOS 16.4+) para o push funcionar.

Sem as chaves VAPID, o sistema funciona normalmente, apenas sem enviar
push. Trocar o par de chaves invalida as inscrições existentes (todos
precisam ativar de novo), então guarde as chaves com o mesmo cuidado
das outras variáveis secretas.
