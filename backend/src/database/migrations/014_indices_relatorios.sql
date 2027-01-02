-- ============================================
-- Agenda Jhoninha - Índices dos relatórios
-- Migration idempotente: pode rodar mais de uma vez.
--
-- A rota de relatórios agrega agendamentos por período, status,
-- cliente e serviço. Estes índices mantêm a leitura limitada às
-- linhas do período mesmo quando o histórico crescer, sem alterar
-- tabelas nem apagar dados.
-- ============================================

CREATE INDEX IF NOT EXISTS idx_agendamentos_relatorio_periodo
  ON agendamentos (inicio, status, cliente_id, servico_id)
  INCLUDE (fim, preco_centavos, barbeiro_id);

CREATE INDEX IF NOT EXISTS idx_agendamentos_relatorio_concluidos_cliente
  ON agendamentos (cliente_id, inicio DESC)
  WHERE status = 'concluido';

ANALYZE agendamentos;
