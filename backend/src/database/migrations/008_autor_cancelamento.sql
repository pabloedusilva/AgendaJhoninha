-- Autor do cancelamento do agendamento, gravado pelo servidor no
-- ato da transição: 'profissional' quando o painel cancela e
-- 'cliente' quando o próprio cliente cancela pela rota pública.
-- Idempotente: pode rodar mais de uma vez sem duplicar nada.
--
-- Cancelamentos anteriores a esta migration ficam com os campos
-- vazios de propósito: não há registro confiável de quem cancelou
-- e a interface não inventa um autor para o histórico antigo.
-- O número 008 evita colidir com a 007 da branch de upload da
-- foto do barbeiro; o migrador aplica por nome de arquivo, então
-- as duas branches podem entrar em qualquer ordem.
ALTER TABLE agendamentos
  ADD COLUMN IF NOT EXISTS cancelado_por TEXT,
  ADD COLUMN IF NOT EXISTS cancelado_por_nome TEXT,
  ADD COLUMN IF NOT EXISTS cancelado_em TIMESTAMPTZ;

-- As constraints entram separadas porque ADD COLUMN IF NOT EXISTS
-- não aceita CHECK inline de forma idempotente em reexecução.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'agendamentos_cancelado_por_valido'
  ) THEN
    ALTER TABLE agendamentos
      ADD CONSTRAINT agendamentos_cancelado_por_valido
      CHECK (cancelado_por IS NULL OR cancelado_por IN ('profissional', 'cliente'));
  END IF;

  -- Autor, nome e instante só existem em agendamento cancelado:
  -- reativar pelo painel limpa os três na mesma escrita.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'agendamentos_cancelamento_coerente'
  ) THEN
    ALTER TABLE agendamentos
      ADD CONSTRAINT agendamentos_cancelamento_coerente
      CHECK (
        status = 'cancelado'
        OR (cancelado_por IS NULL AND cancelado_por_nome IS NULL AND cancelado_em IS NULL)
      );
  END IF;

  -- Nome é o retrato do cliente no ato do cancelamento, com o
  -- mesmo teto prático do cadastro; texto maior é dado inválido.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'agendamentos_cancelado_por_nome_tamanho'
  ) THEN
    ALTER TABLE agendamentos
      ADD CONSTRAINT agendamentos_cancelado_por_nome_tamanho
      CHECK (cancelado_por_nome IS NULL OR char_length(cancelado_por_nome) <= 120);
  END IF;
END $$;
