-- ============================================
-- Limpeza automática de notificações antigas
-- Migration idempotente: pode rodar mais de uma vez.
--
-- A tabela notificacoes tinha apenas `lida` e `ocultada_em`, sem a
-- data em que foi lida e sem uma data de expiração própria. A nova
-- coluna `lida_em` permite aplicar a retenção a partir da leitura,
-- sem apagar uma notificação antiga que acabou de ser lida.
--
-- Registros já lidos antes desta migration não têm a data real da
-- leitura. Para os visíveis, o backfill usa o instante da migration:
-- é a opção conservadora e eles só entram na limpeza 30 dias depois.
-- Para os ocultados, `ocultada_em` já é a data conhecida em que
-- saíram do painel e foram marcados como lidos.
--
-- Índices parciais pequenos atendem somente às linhas elegíveis:
-- - lidas e visíveis, pela data da leitura;
-- - lidas e ocultadas, pela data em que saíram do painel;
-- - lembretes push terminais antigos, pelo horário do agendamento.
-- Não lidas, pendentes/processando e registros recentes ficam fora.
-- O autovacuum do PostgreSQL reaproveita o espaço liberado pelos
-- DELETEs em lotes; nenhum VACUUM manual é executado pela aplicação.
-- ============================================

ALTER TABLE notificacoes
  ADD COLUMN IF NOT EXISTS lida_em TIMESTAMPTZ;

UPDATE notificacoes
   SET lida_em = COALESCE(ocultada_em, now())
 WHERE lida = TRUE
   AND lida_em IS NULL;

-- Uma notificação não lida não pode carregar data de leitura.
-- A constraint é criada uma única vez e validada sobre os dados já
-- corrigidos pelo backfill acima.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'notificacoes_lida_em_coerente'
       AND conrelid = 'public.notificacoes'::regclass
  ) THEN
    ALTER TABLE notificacoes
      ADD CONSTRAINT notificacoes_lida_em_coerente
      CHECK (lida = TRUE OR lida_em IS NULL);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_notificacoes_limpeza_lidas
  ON notificacoes (lida_em, id)
  WHERE lida = TRUE
    AND ocultada_em IS NULL
    AND lida_em IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notificacoes_limpeza_ocultadas
  ON notificacoes (ocultada_em, id)
  WHERE lida = TRUE
    AND ocultada_em IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_lembretes_push_limpeza_terminais
  ON lembretes_push_agendamento (inicio_agendamento, atualizado_em, id)
  WHERE status IN ('enviada', 'ignorada', 'cancelada', 'falhou');
