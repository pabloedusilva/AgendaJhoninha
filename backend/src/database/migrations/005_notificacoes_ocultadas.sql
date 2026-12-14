-- Notificações removidas do modal do painel sem apagar do banco.
-- Idempotente: pode rodar mais de uma vez sem duplicar nada.
--
-- "Remover" no painel (arrastar para o lado ou remover todas) apenas
-- marca `ocultada_em`: a notificação sai da listagem e do badge, mas
-- o registro continua no banco para histórico/auditoria e a tabela
-- não sofre DELETE físico a cada limpeza do modal.
ALTER TABLE notificacoes
  ADD COLUMN IF NOT EXISTS ocultada_em TIMESTAMPTZ;

-- A listagem do modal só enxerga as visíveis, mais recentes primeiro:
-- índice parcial pequeno, sem pesar nas consultas do dia a dia.
CREATE INDEX IF NOT EXISTS idx_notificacoes_visiveis_criado
  ON notificacoes (criado_em DESC)
  WHERE ocultada_em IS NULL;
