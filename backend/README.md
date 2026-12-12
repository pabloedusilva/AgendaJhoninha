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
