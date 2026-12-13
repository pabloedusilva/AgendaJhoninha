# Backend — Agenda Jhoninha

API Node.js (Express) com PostgreSQL (Supabase). Veja o README da raiz para
a visão geral, desenvolvimento local e deploy.

## Rotas

### Públicas (`/api/publico`)

| Método | Rota | Descrição |
| --- | --- | --- |
| GET | `/loja` | perfil da barbearia, horários e se está aberta agora |
| GET | `/barbeiros` | barbeiros ativos |
| GET | `/servicos` | serviços ativos |
| GET | `/disponibilidade?barbeiroId&servicoId&data` | horários do dia com disponibilidade |
| POST | `/agendamentos` | cria agendamento (409 se o horário foi ocupado) |
| GET | `/agendamentos?telefone=` | agendamentos do cliente |
| PATCH | `/agendamentos/:id/cancelar` | cancela o próprio agendamento |
| GET | `/notificacoes-push/chave-publica` | chave pública VAPID e se o push está configurado |
| POST/DELETE | `/notificacoes-push/inscricoes` | ativa/desativa push do cliente (telefone + inscrição) |
| POST | `/notificacoes-push/inscricoes/status` | estado da inscrição deste aparelho |

Saúde: `GET /api/saude`.

### Administrador (`/api/admin`, exige login)

| Método | Rota | Descrição |
| --- | --- | --- |
| POST | `/autenticacao/login` · `/renovar` · `/logout` | sessão do admin |
| GET | `/autenticacao/eu` · PUT `/autenticacao/senha` | conta |
| GET/POST | `/agendamentos` | listar (filtros) e criar manual |
| GET | `/agendamentos/:id` · PATCH `/agendamentos/:id/status` | detalhes e status |
| GET/POST/PATCH/DELETE | `/barbeiros[/:id]` | equipe (DELETE desativa) |
| GET/POST/PATCH/DELETE | `/servicos[/:id]` | serviços (DELETE desativa) |
| GET/PUT | `/barbeiros/:id/funcionamento` | períodos por dia da semana |
| GET/POST/DELETE | `/bloqueios[/:id]` | folgas e bloqueios |
| GET/PUT | `/perfil` | perfil da barbearia |
| GET | `/notificacoes` · PATCH `/notificacoes/:id/lida` | notificações |
| GET | `/estatisticas` | resumo do painel |
| GET | `/notificacoes-push/chave-publica` | chave pública VAPID |
| POST/DELETE | `/notificacoes-push/inscricoes` | ativa/desativa push do admin logado |
| POST | `/notificacoes-push/inscricoes/status` | estado da inscrição deste aparelho |

## Segurança

- Helmet, CORS por allowlist (`CORS_ORIGENS`), corpo limitado a 64 KB;
- rate limit global, de login (10/15 min) e de agendamento;
- senha com bcrypt, JWT de acesso curto, refresh em cookie `httpOnly`
  com rotação e hash no banco, verificação de Origin nas rotas de cookie;
- validação de entrada com zod, SQL sempre parametrizado;
- preço/duração resolvidos no servidor; erros genéricos em JSON;
- variáveis de ambiente validadas na subida (segredo fraco não sobe).

## Banco de dados

Migrations em `src/database/migrations/` (idempotentes, registradas em
`_migrations`). `npm run migrar` aplica; `npm run seed` cria o admin
(a partir de `ADMIN_USUARIO`/`ADMIN_SENHA`), o barbeiro, o funcionamento
padrão e os serviços, sem duplicar em reexecuções.

## Notificações push

Módulo `src/modulos/notificacoes-push/` (biblioteca `web-push`):

- inscrições por aparelho na tabela `inscricoes_push` (migration 003),
  cliente vinculado ao telefone e admin ao administrador autenticado;
- eventos: cliente agenda (confirmação ao cliente + aviso ao barbeiro),
  cliente cancela (aviso ao barbeiro), barbeiro cancela/marca falta/
  reativa (aviso ao cliente). Concluir atendimento não gera push;
- envio assíncrono em fila com concorrência limitada, retry com espera
  crescente, dedupe por evento+agendamento e limpeza automática de
  inscrições expiradas (404/410); falha de push nunca quebra a API;
- chave privada VAPID só em variável de ambiente; sem o trio
  `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT`, o push fica
  desligado e o restante funciona normalmente.
