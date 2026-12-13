# Como configurar o backup do AgendaJhoninha (passo a passo)

Guia para o Pablo ativar o backup automático no Cloudflare R2.
O código já está pronto na branch `feature/backup-cloudflare-r2`.
Faltam só os passos abaixo, que dependem das suas contas
(GitHub, Cloudflare e Supabase). Faça na ordem.

> Resumo do que vai funcionar no fim: a cada 6 horas o GitHub
> Actions gera um backup completo do banco, criptografa
> (AES-256-GCM), envia para o bucket `agendajhoninha-backups`
> no R2, valida baixando de volta e guarda um manifesto.
> Retenção: diários por 30 dias, semanais por 8 semanas,
> mensais por 12 meses. Perda máxima teórica: ~6 horas de
> dados (o plano gratuito do Supabase não tem PITR/WAL).

---

## Passo 1 — Rotacionar as credenciais do R2

As credenciais do R2 que passaram pelo chat devem ser
consideradas expostas. Crie novas e revogue as antigas:

1. Entre no painel da Cloudflare → **R2 Object Storage** →
   **Manage R2 API Tokens** (Gerenciar tokens da API do R2).
2. Crie um token novo com permissão de **ler, escrever e
   listar objetos** apenas no bucket `agendajhoninha-backups`.
3. Anote, só para você: **Access Key ID**, **Secret Access
   Key** e o **endpoint** no formato
   `https://<account_id>.r2.cloudflarestorage.com`.
4. Não cole esses valores em chat, código ou arquivo do
   repositório. Eles vão direto para os secrets do GitHub
   (passo 4).
5. Depois que o primeiro backup manual funcionar (passo 6),
   volte aqui e **revogue o token antigo**.

## Passo 2 — Gerar a chave de criptografia

Esta é a chave que protege os backups. **Sem ela, nenhum
backup pode ser restaurado.** Gere no seu computador:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Guarde o resultado em um gerenciador de senhas (ex.: o do
celular/navegador) com o nome "AgendaJhoninha — chave de
criptografia do backup". Guarde uma cópia **fora** do GitHub
e **fora** do R2. Nunca guarde a chave junto dos backups.

## Passo 3 — Pegar a DATABASE_URL certa no Supabase

1. Painel do Supabase → seu projeto → **Connect** (ou
   Settings → Database → Connection string).
2. Para o backup, prefira a **conexão direta/sessão**
   (host `db.<projeto>.supabase.co`, porta `5432`), **não**
   o pooler em modo transaction (porta `6543`). O `pg_dump`
   funciona melhor na conexão direta.
3. Aproveite e **rotacione a senha do banco** que passou
   pelo chat (Settings → Database → Reset database password)
   e atualize a `DATABASE_URL` também no Render, senão a
   API para de conectar.

## Passo 4 — Cadastrar os secrets no GitHub

No repositório `AgendaJhoninha`:
**Settings → Secrets and variables → Actions → New repository secret**

Cadastre um por um, com estes nomes exatos:

| Nome do secret | Valor |
|---|---|
| `DATABASE_URL` | Connection string direta do Supabase (passo 3) |
| `R2_ENDPOINT` | `https://<account_id>.r2.cloudflarestorage.com` |
| `R2_ACCESS_KEY_ID` | Access Key ID do token novo (passo 1) |
| `R2_SECRET_ACCESS_KEY` | Secret Access Key do token novo (passo 1) |
| `R2_BUCKET` | `agendajhoninha-backups` |
| `BACKUP_CHAVE_CRIPTOGRAFIA` | Chave gerada no passo 2 |
| `BACKUP_ALERTA_WEBHOOK_URL` | (opcional) URL de webhook chamada em falha/atraso |

Confira os nomes letra por letra: um nome errado faz o
workflow falhar com erro de variável obrigatória.

## Passo 5 — Aplicar o workflow e fazer o merge

O agendamento roda pelo GitHub Actions, mas o app da Muse
não tem permissão para publicar arquivos de workflow.
Por isso o workflow foi entregue como patch. No seu
computador, dentro do clone do repositório:

```bash
git fetch origin
git checkout feature/backup-cloudflare-r2
git apply backup-workflow.patch
git add .github/workflows/backup.yml
git commit -m "ci(backup): agenda backup a cada 6 horas no GitHub Actions"
git push origin feature/backup-cloudflare-r2
```

Depois, no GitHub, abra o Pull Request de
`feature/backup-cloudflare-r2` para a `develop`, revise e
faça o merge. **Importante:** o agendamento (cron) do
GitHub Actions só roda a partir da branch padrão do
repositório. Se a branch padrão for a `main`, o backup
automático só começa depois que esse código chegar nela.
A execução manual (passo 6) funciona em qualquer branch.

## Passo 6 — Rodar o primeiro backup manualmente

1. GitHub → aba **Actions** → workflow **Backup (Cloudflare R2)**
   → **Run workflow** → escolha a branch com o código → Run.
2. Acompanhe a execução. No fim, o passo
   "Verificar backup recém-criado" precisa passar.
3. Confira no painel da Cloudflare → R2 →
   `agendajhoninha-backups`: devem existir as pastas
   `database/full/AAAA/MM/DD/` (arquivo `.dump.enc`) e
   `manifests/AAAA/MM/DD/` (arquivo `manifesto_*.json`).
4. Abra o manifesto e confira `"status": "concluido"` e a
   validação registrada. Só então revogue o token antigo
   do R2 (passo 1, item 5).

## Passo 7 — Primeiro teste de restauração (obrigatório)

Backup sem restauração testada é esperança, não backup.
Teste em um banco **descartável**, nunca em produção:

1. Crie um projeto Supabase novo e vazio (ou um PostgreSQL
   local) só para o teste.
2. No seu computador, com Node ≥ 20 e cliente PostgreSQL
   (`pg_restore`) instalados:

   ```bash
   cd backend
   npm ci
   # Defina no ambiente as mesmas variáveis do passo 4
   # (DATABASE_URL, R2_*, BACKUP_CHAVE_CRIPTOGRAFIA) e:
   DATABASE_URL_RESTAURACAO=<connection string do banco de teste> \
     npm run restaurar-backup
   ```

   Sem `--id`, restaura o backup válido mais recente.
   O script confere os checksums antes de restaurar e
   recusa restaurar sobre o host de produção sem a flag
   `--confirmar-producao`.
3. Rode `npm run migrar` apontando para o banco de teste e
   valide: contagem de agendamentos e clientes, login do
   admin e disponibilidade de horários.
4. Anote a data e o resultado. Repita **uma vez por mês**.

## Passo 8 — Alertas (opcional, recomendado)

- Falha de backup ou backup atrasado faz o workflow falhar,
  e o GitHub avisa por e-mail quem fez o último push.
  Confira se as notificações do GitHub estão ligadas.
- Se quiser aviso em outro lugar, cadastre o secret
  `BACKUP_ALERTA_WEBHOOK_URL` com a URL de um webhook que
  aceite POST em JSON.
- Verificação manual a qualquer momento, no `backend/` com
  as variáveis no ambiente: `npm run verificar-backup`
  (alerta se o último backup tiver mais de 8 horas).

## Se algo falhar

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| Workflow não aparece na aba Actions | Patch do passo 5 não aplicado/mergeado | Aplicar o patch e fazer o merge |
| Erro de variável obrigatória | Secret com nome errado ou faltando | Conferir a tabela do passo 4 |
| Erro 401/403 no R2 | Token revogado, permissão ou endpoint errados | Criar token novo restrito ao bucket e atualizar os secrets |
| Erro de conexão com o banco | Senha rotacionada sem atualizar o secret, ou pooler transaction | Usar a conexão direta (porta 5432) e a senha atual |
| Backup conclui, mas restauração falha no checksum/chave | Chave de criptografia trocada | Usar a chave guardada no passo 2; para rotacionar, ver `docs/BACKUP-E-RECUPERACAO.md` |
| Cron não rodou no horário | GitHub pode atrasar crons; ou código fora da branch padrão | A verificação diária cobre a ausência; garanta o código na branch padrão |

## Pendências de segurança que continuam suas

- Rotacionar as credenciais do R2 que passaram pelo chat (passo 1).
- Rotacionar a senha do banco Supabase que passou pelo chat (passo 3).
- Trocar a senha inicial fraca do usuário admin no primeiro acesso.
- Guardar a chave de criptografia fora do GitHub e do R2 (passo 2).

Detalhes técnicos, arquitetura, retenção, rotação de chave e
recuperação de desastre: `docs/BACKUP-E-RECUPERACAO.md`.
