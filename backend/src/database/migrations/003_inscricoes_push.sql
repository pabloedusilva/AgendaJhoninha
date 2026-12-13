-- ============================================
-- Agenda Jhoninha - Inscrições de notificação push
-- Migration idempotente: pode rodar mais de uma vez.
--
-- Cada linha é um aparelho/navegador que ativou as notificações:
-- - tipo 'cliente': identificado pelo telefone (mesma identidade do
--   app público, que não tem senha). cliente_id é preenchido quando
--   o cliente já existe na tabela clientes.
-- - tipo 'admin': vinculado ao administrador autenticado no painel.
--
-- O endpoint é único e funciona como segredo da inscrição: só quem
-- o conhece (o próprio navegador) consegue cancelar a inscrição.
-- As chaves p256dh/auth são as chaves públicas do navegador para
-- cifrar o payload; a chave privada VAPID nunca vai para o banco.
-- ============================================

CREATE TABLE IF NOT EXISTS inscricoes_push (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo TEXT NOT NULL CHECK (tipo IN ('cliente', 'admin')),
  cliente_id UUID REFERENCES clientes(id) ON DELETE CASCADE,
  telefone TEXT,
  administrador_id UUID REFERENCES administradores(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  chave_p256dh TEXT NOT NULL,
  chave_auth TEXT NOT NULL,
  user_agent TEXT,
  ativa BOOLEAN NOT NULL DEFAULT TRUE,
  falhas_consecutivas INTEGER NOT NULL DEFAULT 0,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  ultimo_uso_em TIMESTAMPTZ,
  ultima_falha_em TIMESTAMPTZ,
  CHECK (
    (tipo = 'cliente' AND telefone IS NOT NULL AND administrador_id IS NULL)
    OR (tipo = 'admin' AND administrador_id IS NOT NULL AND telefone IS NULL)
  )
);

-- Busca das inscrições ativas de um cliente pelo telefone.
CREATE INDEX IF NOT EXISTS idx_inscricoes_push_cliente
  ON inscricoes_push (telefone) WHERE tipo = 'cliente' AND ativa;

-- Busca das inscrições ativas dos administradores.
CREATE INDEX IF NOT EXISTS idx_inscricoes_push_admin
  ON inscricoes_push (administrador_id) WHERE tipo = 'admin' AND ativa;
