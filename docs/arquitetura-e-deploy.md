# Arquitetura e deploy

O AgendaJhoninha é dividido em três serviços independentes, descritos no arquivo `render.yaml` da raiz do repositório:

| Serviço | O que é | Pasta |
| --- | --- | --- |
| `agenda-jhoninha-api` | API em Node.js e Express, com todas as regras de negócio | `backend/` |
| `agenda-jhoninha-app` | App público do cliente, em React e Vite | `frontend/app/` |
| `agenda-jhoninha-admin` | Painel do administrador, em React e Vite | `frontend/admin/dashboard/` |

Os dois frontends são sites estáticos. Eles não acessam o banco diretamente: toda leitura e escrita passa pela API. O banco é PostgreSQL, hospedado no Supabase, e só a API conhece a string de conexão.

## Por que os frontends buildam a partir de `frontend/`

O `rootDir` dos dois serviços estáticos é `frontend/`, e não a pasta de cada app. Isso acontece porque os builds importam arquivos que ficam fora da pasta individual de cada um: a pasta global `frontend/imagens/` e, no caso da dashboard, também `frontend/admin/auth/`. Com a raiz em `frontend/`, o comando de build entra na pasta do app, instala as dependências e publica o `dist` correspondente.

As rotas dos estáticos são reescritas apenas para os caminhos conhecidos de cada app. Não existe uma regra curinga mandando tudo para o `index.html`. Com isso, um arquivo que não existe responde 404 de verdade, em vez de devolver HTML que o navegador poderia guardar em cache como se fosse imagem ou script.

## Banco de dados e migrations

As migrations ficam em `backend/src/database/migrations/`, numeradas em ordem de aplicação. Elas nunca rodam sozinhas na subida da API. Para aplicar, o comando é:

```bash
cd backend
npm run migrar
```

O migrador usa um lock do próprio PostgreSQL para impedir duas execuções ao mesmo tempo, registra o que já foi aplicado na tabela `_migrations` e roda cada arquivo em sua própria transação. Se uma migration falhar, ela é desfeita por completo e o processo termina com erro, sem aplicar as seguintes.

Não existem migrations de descida. Uma vez aplicada, uma alteração de estrutura só é revertida com uma nova migration. Também não há conferência de conteúdo dos arquivos já aplicados: editar uma migration antiga não faz o sistema reaplicá-la.

Na subida, antes de abrir a porta, a API confere se as tabelas e colunas obrigatórias existem. Se o banco responder e o esquema estiver incompleto, o processo encerra com uma mensagem pedindo para rodar as migrations. Isso evita um deploy “verde” com a API quebrada por falta de migration. Se o banco estiver inacessível na subida, o comportamento é outro: a API sobe, a tela de carregamento dos frontends aguarda e as rotas que dependem do banco respondem erro genérico até ele voltar.

A conexão com o banco usa um pool enxuto, com no máximo 5 conexões por padrão (`DATABASE_POOL_MAX`). Rajadas de requisições aguardam na fila do pool em vez de abrir conexões novas. Em produção, a string de conexão deve ser a do pooler do Supabase em modo transaction, porta 6543. Com `DATABASE_CA_CERT` preenchida, o certificado do banco é verificado; sem ela, a conexão continua cifrada, mas o certificado não é autenticado.

## Verificação de saúde

A rota pública `GET /health` responde apenas `{ "status": "ok" }`, depois de confirmar que o banco responde a uma consulta simples. O resultado fica em cache por 5 segundos, para a tela de carregamento e o Render poderem consultar sem pesar no banco. Os caminhos `/api/health` e `/api/saude` são equivalentes.

Essa rota prova somente que o banco responde. Ela não confere migrations, nem serviços externos como o armazenamento de backup ou o envio de notificações.

Ao abrir, o app do cliente e a dashboard consultam `/health` antes de qualquer outra chamada. Se a API responder rápido, o sistema abre direto. Se demorar, aparece a tela de carregamento com a logo. Se a API cair durante o uso, a tela volta a aparecer e some sozinha quando o serviço responde de novo.

## Ordem segura de publicação

Os três serviços acompanham a branch `main` e estão com o deploy automático desligado (`autoDeployTrigger: 'off'`). Isso é proposital: um merge não pode subir a API nova antes de as migrations serem aplicadas no banco.

A sequência de publicação é:

1. Merge da branch de trabalho na `develop` e conferência do resultado.
2. Merge da `develop` na `main`, conferindo que a base do pull request é mesmo a `main`.
3. `npm run migrar` na pasta `backend`, contra o banco do Supabase.
4. Deploy manual da API no Render.
5. Deploy manual do app do cliente e da dashboard.
6. Conferência no ar: `/health`, login e atualização da página na dashboard, um agendamento de teste, imagens na tela de agendar e abertura do PWA fechando e reabrindo o atalho.

Se a API nova falhar depois do deploy, o caminho preferido é corrigir a variável ou a migration que faltou e publicar de novo. Voltar a API para a versão anterior só é seguro se a versão antiga tolerar a estrutura atual do banco. Migrations não devem ser apagadas para “voltar atrás”.

## Variáveis de ambiente

As variáveis ficam no painel do Render, por serviço. O `render.yaml` declara os nomes e quais são preenchidas manualmente; nenhum valor secreto vai para o Git.

Na API, as principais são `URL_APP_CLIENTE` e `URL_DASHBOARD` (endereços públicos HTTPS dos dois frontends, sem barra no final), `DATABASE_URL`, `DATABASE_CA_CERT` e o trio opcional de notificações `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` e `VAPID_SUBJECT`. O `JWT_SECRET` é gerado uma única vez na criação do serviço e não deve ser regenerado em ressincronizações do blueprint, porque isso derruba as sessões existentes.

Não se deve criar `CORS_ORIGENS` nem `URL_API` manualmente no Render. As origens permitidas são derivadas das URLs dos frontends, e a URL da própria API vem do ambiente do Render. Uma cópia manual divergente quebra a sessão sem erro evidente.

Nos frontends, as variáveis são `VITE_APP_URL`, `VITE_API_URL` e a URL do outro frontend (`VITE_DASHBOARD_URL` no app, `VITE_CLIENTE_URL` na dashboard). O build de produção falha se alguma delas faltar ou apontar para endereço local ou sem HTTPS. É melhor o build quebrar do que publicar um app apontando para o lugar errado.

A API valida a configuração inteira na subida. URL pública sem HTTPS em produção, segredo de sessão curto ou com aparência de exemplo, trio de notificações incompleto e `NODE_ENV` diferente de `production` no Render impedem a API de subir, com a mensagem apontando a variável com problema.
