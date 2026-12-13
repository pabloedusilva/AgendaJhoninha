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
| GET | `/notificacoes` · PATCH `/notificacoes/:id/lida` · PATCH `/notificacoes/lidas` | notificações (marcar uma ou todas) |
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

Desempenho (contra sobrecarga com muitas requisições simultâneas):

- pool enxuto e configurável (`DATABASE_POOL_MAX`, padrão 5) com
  timeouts de conexão, consulta, trava e transação ociosa
  (`DATABASE_TIMEOUT_MS`, padrão 10000); use o pooler do Supabase em
  modo transaction (porta 6543);
- cache em memória com coalescência de chamadas simultâneas para
  catálogo/perfil/funcionamento (60s), disponibilidade (5s) e
  estatísticas (30s), invalidado a cada escrita correspondente;
- disponibilidade resolvida em 1 consulta, estatísticas com varredura
  só do mês em diante e índices dedicados na migration `002`;
- rate limit próprio para leitura pública e para renovação de sessão;
  banco saturado responde 503 com `Retry-After`.
