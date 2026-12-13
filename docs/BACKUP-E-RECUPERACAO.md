# Backup e recuperação de desastres — AgendaJhoninha

## Auditoria (resumo)

- **Banco:** PostgreSQL no Supabase. No plano atual (gratuito) não há acesso a WAL, arquivamento contínuo nem Point-in-Time Recovery (PITR); backups nativos do provedor também não estão disponíveis nesse plano. Portanto **não existe backup incremental real** nesta infraestrutura — qualquer "incremental" caseiro seria falsa segurança.
- **Backend:** Node/Express no Render (plano gratuito, dorme sem uso). Agendamento dentro do backend não é confiável.
- **Arquivos:** não há upload nem Supabase Storage. Fotos de barbeiros e imagens de serviços são URLs externas (`foto_url`/`imagem_url`).
- **Estrutura:** `backend/` (config, database/migrations, middlewares, modulos, rotas, utilitarios, scripts, testes com `node:test`), `frontend/app`, `frontend/admin/dashboard`, deploy por `render.yaml`. Commits em Conventional Commits em português.

## Arquitetura implementada

Backup **completo** com `pg_dump` (formato customizado, comprimido) a cada **6 horas** no **GitHub Actions** (independente do Render), criptografado com **AES-256-GCM** antes do envio ao **Cloudflare R2** (bucket `agendajhoninha-backups`), com manifesto JSON, checksum SHA-256, validação por download de volta + descriptografia, lock contra execuções simultâneas, retry com backoff e retenção avô-pai-filho (diários 30 dias, semanais 8, mensais 12; o mais recente nunca é apagado). Imagens referenciadas por URL são copiadas para o R2 (só as alteradas, por hash).

Organização no bucket:

```
database/full/AAAA/MM/DD/backup_<id>.dump.enc
manifests/AAAA/MM/DD/manifesto_<id>.json
storage/<origem>/<registro>/<hash>.enc
storage/ultimo-inventario.json
locks/backup.lock
```

### RPO/RTO honestos

- **RPO real: até ~6 horas** (intervalo entre backups completos). O RPO desejado de 1h exigiria PITR (plano pago do Supabase) ou backups completos de hora em hora, com custo de conexão/CPU no banco gratuito — não recomendado sem medir.
- **RTO estimado: 1–4 horas** para restaurar em um novo projeto Supabase + redeploy, dependendo de acesso às credenciais e à chave de criptografia. Só vira número comprovado após o primeiro teste de restauração real (ver abaixo).

## Variáveis de ambiente (secrets)

Configure em **GitHub → Settings → Secrets and variables → Actions** (nunca no Git):

| Variável | Descrição |
|---|---|
| `DATABASE_URL` | Connection string do Supabase (para backup, prefira a conexão direta/sessão, não o pooler transaction) |
| `R2_ENDPOINT` | `https://<account_id>.r2.cloudflarestorage.com` |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | Credenciais S3 do R2, restritas ao bucket |
| `R2_BUCKET` | `agendajhoninha-backups` |
| `BACKUP_CHAVE_CRIPTOGRAFIA` | 32 bytes em base64. Gere: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `BACKUP_ALERTA_WEBHOOK_URL` | (opcional) webhook POST chamado em falha/atraso |

**A chave de criptografia é o item mais crítico:** sem ela, nenhum backup pode ser restaurado. Guarde uma cópia fora do GitHub e fora do R2 (gerenciador de senhas). Nunca guarde a chave junto dos backups.

## Rotação

- **Credenciais R2:** crie um novo token restrito ao bucket, atualize os secrets, rode um backup manual (Actions → Backup → Run workflow), confirme e só então revogue o token antigo. Credenciais que já passaram por chat devem ser rotacionadas.
- **Chave de criptografia:** gere a nova chave, defina `BACKUP_CHAVE_ID=v2`, coloque a nova em `BACKUP_CHAVE_CRIPTOGRAFIA` e a antiga em `BACKUP_CHAVES_ANTERIORES=v1:<base64 antiga>`. Backups novos usam a nova; antigos continuam restauráveis.

## Restaurar (recuperação de desastre)

Pré-requisitos: Node ≥ 20, cliente PostgreSQL (`pg_restore`), acesso ao R2 e à chave de criptografia.

1. Crie o banco de destino (novo projeto Supabase ou PostgreSQL local). **Nunca teste restauração em produção.**
2. No `backend/`, com as variáveis de backup no ambiente:
   ```bash
   npm ci
   DATABASE_URL_RESTAURACAO='postgres://...' npm run restaurar-backup            # mais recente
   DATABASE_URL_RESTAURACAO='postgres://...' npm run restaurar-backup -- --id=<id>
   ```
   O script confere checksums, descriptografa e roda `pg_restore`. Restaurar sobre o host de produção exige `--confirmar-producao`.
3. Rode `npm run migrar` no destino (garante migrations/extensões do provedor) e valide: contagem de agendamentos/clientes, login admin, disponibilidade.
4. Aponte `DATABASE_URL` do Render para o novo banco e redeploy.
5. Imagens: o inventário em `storage/ultimo-inventario.json` lista URL original, hash e caminho da cópia criptografada no R2.

## Teste de restauração (mensal, obrigatório)

Backup sem restauração testada é esperança, não backup. Uma vez por mês: restaure o backup mais recente em um banco descartável (passos acima), confira registros e relações, e registre data/resultado. O primeiro teste real depende dos secrets configurados.

## Monitoramento e alertas

- Cada execução loga JSON estruturado (início, conclusão, retenção, falhas) sem segredos.
- Falha de backup e backup atrasado/ausente disparam o webhook opcional e fazem o workflow falhar (GitHub notifica por e-mail).
- Verificação manual: `npm run verificar-backup`.
- Consumo: dumps de um banco pequeno têm poucos MB; com a retenção acima, o bucket fica muito abaixo da franquia gratuita do R2 (10 GB). Acompanhe no painel da Cloudflare.

## Limitações conhecidas

- Sem WAL/PITR no plano atual do Supabase: não há restauração para um instante arbitrário, só para o horário de um backup completo.
- Roles, permissões e extensões gerenciadas pelo Supabase não vão no dump (`--no-owner --no-privileges` de propósito, para restaurar em outro projeto); são recriadas pelo provedor + migrations.
- O R2 não oferece imutabilidade/WORM no plano atual: a proteção contra exclusão é token restrito ao bucket + retenção conservadora + nunca apagar o backup mais recente. Considere versionamento/lifecycle do bucket no painel.
- GitHub Actions pode atrasar crons em horários de pico; a verificação diária cobre a ausência.
