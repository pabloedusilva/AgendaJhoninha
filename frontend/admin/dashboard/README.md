# AgendaJhoninha - Dashboard - frontend

Aplicação PWA para gerenciamento de agendamentos da barbearia Jhoninha do Corte.

## API

O painel consome a API real do backend (`/api/admin/...`). A URL base vem de
`VITE_API_URL` — copie `.env.example` para `.env` e ajuste (ex.:
`http://localhost:3000`). Sem a variável, as chamadas são relativas à origem
do painel.

A camada de API tipada fica em `src/lib/api.ts`:

- o access token vive **somente em memória** (nunca em localStorage);
- o refresh token é o cookie httpOnly do backend, por isso toda chamada usa
  `credentials: 'include'`;
- ao abrir o painel e em respostas 401, a sessão é renovada via
  `POST /api/admin/autenticacao/renovar` (uma tentativa) e a chamada é repetida;
- erros do backend (`{ erro: { codigo, mensagem } }`) são exibidos nas telas.

O `localStorage` guarda apenas preferências de interface deste dispositivo
(estilo da navegação, exibição de Instagram/WhatsApp e notificações push do
navegador). Todos os dados (agendamentos, serviços, profissionais, horários,
bloqueios, perfil, notificações e estatísticas) vêm da API.

## Comandos

```bash
npm install
npm run dev     # desenvolvimento (porta 5175)
npm run build   # build de produção em dist/
npx tsc --noEmit # checagem de tipos
```
