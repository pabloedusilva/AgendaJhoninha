-- Sessões persistentes ("manter conectado") e troca de usuário.
-- Idempotente: pode rodar mais de uma vez sem duplicar nada.

-- Família da sessão: todas as rotações de um mesmo login.
-- Sessões antigas ganham uma família própria cada uma.
ALTER TABLE sessoes_refresh
  ADD COLUMN IF NOT EXISTS familia_id UUID NOT NULL DEFAULT gen_random_uuid();

-- true = cookie persistente ("manter conectado");
-- false = cookie de sessão do navegador, prazo curto no servidor.
ALTER TABLE sessoes_refresh
  ADD COLUMN IF NOT EXISTS persistente BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE sessoes_refresh
  ADD COLUMN IF NOT EXISTS ultimo_uso_em TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_sessoes_refresh_familia
  ON sessoes_refresh (familia_id)
  WHERE revogada_em IS NULL;

CREATE INDEX IF NOT EXISTS idx_sessoes_refresh_admin_ativas
  ON sessoes_refresh (administrador_id, expira_em)
  WHERE revogada_em IS NULL;

-- Nome de usuário único sem diferenciar maiúsculas/minúsculas:
-- "Jhoninha" e "jhoninha" não podem coexistir.
CREATE UNIQUE INDEX IF NOT EXISTS idx_administradores_usuario_lower
  ON administradores (lower(usuario));
