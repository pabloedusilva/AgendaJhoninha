# AgendaJhoninha - Dashboard

Formulário de login para acessar o painel administrativo do AgendaJhoninha.

O login é real: `POST /api/admin/autenticacao/login` (ver
`dashboard/src/lib/api.ts`). O access token fica somente em memória e a
sessão é restaurada ao abrir o painel pelo cookie httpOnly de refresh
(`POST /api/admin/autenticacao/renovar`). O logout chama
`POST /api/admin/autenticacao/logout`. Nenhuma credencial é gravada no
navegador.
