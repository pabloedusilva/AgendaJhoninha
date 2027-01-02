-- ============================================
-- Conclusão automática de agendamentos vencidos
-- Migration idempotente: pode rodar mais de uma vez.
--
-- concluido_automaticamente_em distingue a conclusão feita pelo
-- processador da conclusão manual do painel. Fica NULL na manual e
-- nos registros antigos; nenhuma linha existente é reescrita aqui.
-- O índice parcial cobre exatamente a busca do cron: confirmados
-- ordenados pelo fim do atendimento.
-- ============================================

ALTER TABLE agendamentos
  ADD COLUMN IF NOT EXISTS concluido_automaticamente_em TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_agendamentos_confirmados_fim
  ON agendamentos (fim, id)
  WHERE status = 'confirmado';

ANALYZE agendamentos;
