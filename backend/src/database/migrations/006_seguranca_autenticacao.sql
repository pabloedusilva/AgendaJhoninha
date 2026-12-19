-- ============================================
-- Segurança da autenticação administrativa.
-- Idempotente e incremental: não apaga sessões nem dados.
--
-- - familias_sessao: cada login vira uma família com prazo absoluto,
--   persistência e encerramento definitivo próprios. Logout e troca
--   de credenciais encerram a família; nenhuma tolerância de corrida
--   pode ressuscitá-la, e uma família nunca justifica a renovação de
--   outra.
-- - versao_token: incrementada na troca de senha/usuário para
--   revogar imediatamente os access tokens emitidos antes.
-- - sucessor_*: durante a janela curta de concorrência (30s), a
--   linha do token substituído guarda o token sucessor CIFRADO
--   (AES-256-GCM na aplicação), para requisições duplicadas
--   receberem exatamente o mesmo cookie, sem rotações incompatíveis
--   e sem refresh token em texto puro no banco.
--
-- Reversão manual (se um dia for necessária): remover as colunas
-- sucessor_* e versao_token e a tabela familias_sessao. Isso volta
-- ao comportamento anterior e NÃO é recomendado em produção.
-- ============================================

-- Garante as colunas da migration 004 mesmo se esta for aplicada
-- isoladamente (o fluxo normal aplica 004 antes, em ordem).
ALTER TABLE sessoes_refresh
  ADD COLUMN IF NOT EXISTS familia_id UUID NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE sessoes_refresh
  ADD COLUMN IF NOT EXISTS persistente BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE sessoes_refresh
  ADD COLUMN IF NOT EXISTS ultimo_uso_em TIMESTAMPTZ;

ALTER TABLE administradores
  ADD COLUMN IF NOT EXISTS versao_token INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS familias_sessao (
  id UUID PRIMARY KEY,
  administrador_id UUID NOT NULL REFERENCES administradores(id) ON DELETE CASCADE,
  persistente BOOLEAN NOT NULL DEFAULT TRUE,
  expira_em TIMESTAMPTZ NOT NULL,
  encerrada_em TIMESTAMPTZ,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Backfill: uma família por familia_id já existente nas sessões.
-- Família sem nenhuma sessão ativa nasce encerrada (no instante da
-- última revogação ou do prazo absoluto), para token antigo nunca
-- voltar a renovar depois desta migration.
INSERT INTO familias_sessao (id, administrador_id, persistente, expira_em, encerrada_em, criado_em)
SELECT
  s.familia_id,
  s.administrador_id,
  bool_or(s.persistente),
  max(s.expira_em),
  CASE
    WHEN bool_or(s.revogada_em IS NULL AND s.expira_em > now()) THEN NULL
    ELSE COALESCE(max(s.revogada_em), max(s.expira_em))
  END,
  min(s.criado_em)
FROM sessoes_refresh s
GROUP BY s.familia_id, s.administrador_id
ON CONFLICT (id) DO NOTHING;

ALTER TABLE sessoes_refresh
  ADD COLUMN IF NOT EXISTS sucessor_token_cifrado TEXT;
ALTER TABLE sessoes_refresh
  ADD COLUMN IF NOT EXISTS sucessor_expira_em TIMESTAMPTZ;

-- Integridade referencial sessão -> família (sem apagar nada).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'sessoes_refresh_familia_fk'
       AND conrelid = 'sessoes_refresh'::regclass
  ) THEN
    ALTER TABLE sessoes_refresh
      ADD CONSTRAINT sessoes_refresh_familia_fk
      FOREIGN KEY (familia_id) REFERENCES familias_sessao(id) ON DELETE CASCADE;
  END IF;
END $$;

-- Consistência do sucessor cifrado: ou os dois campos, ou nenhum.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'sessoes_refresh_sucessor_consistente'
       AND conrelid = 'sessoes_refresh'::regclass
  ) THEN
    ALTER TABLE sessoes_refresh
      ADD CONSTRAINT sessoes_refresh_sucessor_consistente
      CHECK ((sucessor_token_cifrado IS NULL) = (sucessor_expira_em IS NULL));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'administradores_versao_token_positiva'
       AND conrelid = 'administradores'::regclass
  ) THEN
    ALTER TABLE administradores
      ADD CONSTRAINT administradores_versao_token_positiva
      CHECK (versao_token >= 1);
  END IF;
END $$;

-- Índices das consultas de autenticação:
-- - família inteira (inclusive linhas revogadas, para a detecção de
--   reuso e para o encerramento);
-- - sessões ativas do administrador;
-- - famílias ativas do administrador e limpeza por expiração.
-- token_hash já é UNIQUE desde a migration 001.
CREATE INDEX IF NOT EXISTS idx_sessoes_refresh_familia_completa
  ON sessoes_refresh (familia_id, revogada_em);
CREATE INDEX IF NOT EXISTS idx_sessoes_refresh_admin_ativas_v2
  ON sessoes_refresh (administrador_id, expira_em)
  WHERE revogada_em IS NULL;
CREATE INDEX IF NOT EXISTS idx_familias_sessao_admin_ativas
  ON familias_sessao (administrador_id, expira_em)
  WHERE encerrada_em IS NULL;
CREATE INDEX IF NOT EXISTS idx_familias_sessao_expira
  ON familias_sessao (expira_em);
CREATE INDEX IF NOT EXISTS idx_sessoes_refresh_sucessor_expira
  ON sessoes_refresh (sucessor_expira_em)
  WHERE sucessor_token_cifrado IS NOT NULL;
