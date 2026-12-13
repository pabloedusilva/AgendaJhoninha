# Minha conta e sessão persistente — AgendaJhoninha

Documento da branch `fix/minha-conta-e-sessao-persistente`
(derivada da `develop`). Explica o que mudou, como funciona,
por que é seguro e o que você precisa fazer para ativar.

## O que foi corrigido

### 1. Atualizar a página não desloga mais
Antes, ao atualizar o dashboard (F5), a sessão podia cair:
a restauração dependia de uma única chamada de renovação; se a
API estivesse acordando no Render, houvesse falha de rede ou
duas abas disputassem a rotação do token, o painel entendia
como "sessão expirada" e mandava para o login.

Agora:
- a restauração tenta de novo com espera crescente em falha
  transitória (rede/API acordando); só um 401 definitivo
  (sessão realmente inválida/expirada) manda para o login;
- existe uma tolerância curta de 30 segundos para a corrida de
  renovação (F5/duas abas apresentando o token recém-
  substituído), sem ressuscitar sessão encerrada de verdade
  (logout e troca de senha/usuário revogam as famílias).

### 2. Trocar a senha não desloga mais
Antes, trocar a senha revogava TODAS as sessões, inclusive a
atual, e a tela ainda encerrava a sessão local e voltava ao
login. Com senha atual errada, o erro 401 também podia ser
tratado como sessão expirada pelo painel.

Agora:
- senha atual errada: mesmo tratamento aprovado ("Senha atual
  incorreta."), sem deslogar e sem tentar renovar a sessão;
- senha trocada com sucesso: você continua conectado neste
  aparelho (o cookie é rotacionado e um access token novo é
  emitido); as OUTRAS sessões (outros aparelhos) são
  encerradas por segurança;
- a nova senha precisa ter pelo menos 10 caracteres, com
  letra e número, e ser diferente da atual.

### 3. Editar o nome de usuário em Minha conta
- Botão Editar no cartão "Nome de Usuário", no mesmo padrão
  visual existente (nenhum estilo foi alterado);
- exige a senha atual para confirmar;
- formato: 3 a 30 caracteres, letras, números, ponto, hífen
  ou sublinhado; gravado em minúsculas;
- unicidade garantida pelo banco, sem diferenciar maiúsculas
  ("Jhoninha" e "jhoninha" não coexistem): se já estiver em
  uso, erro amigável "Este nome de usuário já está em uso";
- você continua conectado; as outras sessões são encerradas;
- o login passa a aceitar o usuário sem diferenciar
  maiúsculas/minúsculas.

### 4. "Salvar entrada e manter conectado" no login
- Nova opção no login, marcada por padrão, no padrão visual
  existente;
- marcada: a autenticação fica salva por até 30 dias
  (configurável em `REFRESH_TOKEN_DIAS`), com entrada
  automática ao abrir/atualizar o painel, sem digitar senha;
- desmarcada: cookie de sessão do navegador e prazo máximo
  de 12 horas no servidor (`SESSAO_CURTA_HORAS`); ao fechar o
  navegador, pede login de novo;
- o prazo é absoluto desde o login: renovar não estende a
  validade para sempre. Vencido o prazo, pede login de novo;
- Sair (logout) encerra a sessão no servidor de verdade:
  nenhum token daquela sessão renova depois.

## Por que a senha NÃO fica no localStorage

Guardar a senha no `localStorage` seria inseguro: qualquer
script rodando na página (por exemplo, numa falha XSS)
conseguiria ler a senha em texto puro e usá-la em qualquer
lugar, para sempre, até você trocá-la.

O que foi feito no lugar, que é o padrão seguro:
- quem guarda a autenticação é o **cookie httpOnly** de
  refresh: o JavaScript da página não consegue lê-lo;
- no banco fica só o **hash** do refresh token, com rotação
  a cada uso (token antigo deixa de valer);
- o access token (15 minutos) continua só em memória;
- no `localStorage` fica, no máximo, o **nome de usuário**
  (quando "manter conectado" está marcado), só para preencher
  o campo de login. Ao desmarcar a opção num login, ele é
  apagado. Ao trocar o usuário, o lembrado é atualizado.

## Segurança aplicada

- Senha sempre com hash bcrypt (custo 12), nunca em texto puro;
- troca de senha/usuário exige a senha atual, tem limite de
  10 tentativas a cada 15 minutos e verificação de Origin
  (defesa CSRF), além do access token;
- login mantém erro genérico e tempo de resposta constante;
- cookie `httpOnly`, `Secure` e `SameSite=None` em produção
  (frontend e API em domínios diferentes no Render), com
  verificação de Origin nas rotas de cookie;
- validação zod em todas as entradas novas, SQL parametrizado,
  logs sem segredos;
- migration idempotente `004_sessoes_persistentes.sql`:
  família/persistência da sessão e índice único de usuário
  sem diferenciar maiúsculas.

## O que você precisa fazer

1. Revisar e fazer o merge da branch
   `fix/minha-conta-e-sessao-persistente` na `develop`
   (e depois para a `main`, no seu fluxo normal). Sem merge
   e sem deploy, nada muda em produção.
2. Rodar a migration uma vez contra o Supabase, do seu
   computador ou do shell do Render:
   `cd backend && npm run migrar`
   Ela é idempotente (pode rodar de novo sem duplicar).
   **Rode a migration antes/junto do deploy do backend novo**,
   porque o código novo usa as colunas novas da sessão.
3. Variáveis de ambiente: nenhuma obrigatória nova.
   Opcionais no serviço da API no Render, se quiser mudar os
   prazos: `REFRESH_TOKEN_DIAS=30` e `SESSAO_CURTA_HORAS=12`
   (esses já são os padrões).
4. Conferir no Render que `CORS_ORIGENS` contém a URL exata
   do painel admin (sem barra final) e que `NODE_ENV` está
   `production` na API: o cookie cross-site depende disso e
   de HTTPS nos dois serviços.
5. Deploy do backend e do painel admin pelo seu processo
   manual no Render.
6. Teste manual rápido depois do deploy:
   - entrar com "Salvar entrada e manter conectado" marcado,
     atualizar a página (F5) e confirmar que continua dentro;
   - fechar e reabrir o navegador e confirmar a entrada
     automática;
   - em Minha conta, trocar a senha com a atual errada
     (erro claro, sem deslogar) e depois com a certa
     (continua conectado);
   - trocar o nome de usuário e entrar com o novo;
   - sair e confirmar que pede login de novo.

## Limitações honestas

- Cookie cross-site (painel e API em subdomínios diferentes
  do Render) depende de HTTPS e das origens configuradas;
  navegadores com bloqueio agressivo de cookies de terceiros
  podem exigir login mais vezes. A solução definitiva, se um
  dia quiser, é domínio próprio com subdomínios do mesmo
  domínio para painel e API.
- "Manter conectado" vale para aquele aparelho/navegador.
  Em aparelho compartilhado, desmarque a opção e use Sair.
- Sessões criadas antes desta mudança continuam válidas até
  expirarem ou serem revogadas; o comportamento novo vale
  para os próximos logins.

## Atualização 2026-12-13 — "ainda desloga no F5"

Causa comprovada: a branch ainda não tinha sido mergeada
(`develop` em `615444b`, `main` em `3078663`, nenhum PR da
branch), então o painel em produção seguia com o código antigo
e o F5 continuava deslogando. A correção só passa a valer
depois do merge, da migration e do deploy (passos acima).

Reforços aplicados na branch para funcionar mesmo com
configuração imperfeita no Render:

- o cookie de sessão nasce cross-site (`Secure`,
  `SameSite=None`, `Partitioned`) sempre que a requisição chega
  por HTTPS, mesmo se `NODE_ENV` não estiver `production` no
  painel do Render;
- se a Origin do painel não estiver em `CORS_ORIGENS`, o log da
  API mostra a origem exata recusada e as origens configuradas,
  para corrigir sem adivinhar;
- na subida em produção, a API avisa no log se `CORS_ORIGENS`
  só tiver localhost (variável não preenchida).

Formato esperado de `CORS_ORIGENS` no serviço da API:
`https://<url-do-app>,https://<url-do-admin>` — URLs completas,
separadas por vírgula, sem barra no final. Confira as URLs em
Render → serviço do app/admin → URL pública de cada um.

## Atualização 2026-12-13 (2) — sessão no banco + cookie seguro

Arquitetura confirmada e reforçada, do jeito pedido: a sessão
fica salva no servidor (tabela `sessoes_refresh` no banco, só o
hash SHA-256 do token) e o navegador guarda apenas um cookie
seguro `agenda_refresh` (`httpOnly`, `Secure`, `SameSite=None`,
`Partitioned`, caminho `/api/admin/autenticacao`) com um
identificador opaco e aleatório da sessão. A senha nunca é
salva no navegador.

Estado verificado nesta data: a branch
`fix/minha-conta-e-sessao-persistente` continuava sem merge
(`develop` em `615444b`, `main` em `3078663`, último PR o #10).
Portanto o painel em produção ainda roda o código antigo, que
desloga ao recarregar. Não é a correção falhando: ela ainda não
foi mergeada nem deployada.

Reforços novos nesta rodada:

- se a migration `004` ainda não tiver rodado quando o backend
  novo subir, a sessão funciona no esquema antigo do banco (com
  aviso claro no log da API) em vez de quebrar com erro 500.
  A migration continua recomendada e idempotente;
- falha transitória (rede, API acordando no Render, erro 5xx)
  nunca desloga: o painel continua tentando restaurar a sessão
  com espera crescente, sem piscar a tela de login. Só o 401
  definitivo (sessão inválida, expirada ou revogada) manda
  para o login;
- cache do service worker do painel subiu de versão, para o
  deploy novo não ficar preso no JavaScript antigo;
- teste de integração com banco isolado provou, com e sem a
  migration 004: login com "salvar entrada", renovação no F5,
  corrida entre abas, logout revogando de verdade e 401
  definitivo depois do logout.

### Passo exato para parar de deslogar em produção, nesta ordem

1. Merge de `fix/minha-conta-e-sessao-persistente` na `develop`
   e depois da `develop` na `main`, no seu fluxo.
2. Migration no Supabase, do seu computador ou do shell do
   Render: `cd backend && npm run migrar` (idempotente).
3. No Render, serviço da API, conferir as variáveis:
   - `CORS_ORIGENS=https://<url-do-app>,https://<url-do-admin>`
     (URLs completas, vírgula, sem barra final);
   - `NODE_ENV=production`;
   - opcionais: `REFRESH_TOKEN_DIAS=30`,
     `SESSAO_CURTA_HORAS=12` (já são os padrões).
4. Deploy manual do backend e do painel admin.
5. Teste: entrar com "Salvar entrada" marcado; F5 normal e
   hard reset (Ctrl+Shift+R) continuam dentro; fechar e
   reabrir o navegador entra automático.
6. Conferência no navegador: DevTools (F12) → Application →
   Cookies → domínio da API: deve existir o cookie
   `agenda_refresh` com HttpOnly e Secure marcados e validade
   de até 30 dias. Nos logs da API no Render, não deve aparecer
   `[seguranca] Origin fora da allowlist` nem o aviso de
   migration 004 pendente depois do passo 2.
