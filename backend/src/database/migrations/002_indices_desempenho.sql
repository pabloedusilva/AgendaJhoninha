-- ============================================
-- Agenda Jhoninha - Índices de desempenho
-- Migration idempotente: pode rodar mais de uma vez.
--
-- Contexto: o banco estava sobrecarregando com muitas requisições
-- simultâneas. Além do cache/coalescência na API e do pool enxuto,
-- estes índices fazem as consultas quentes (disponibilidade,
-- estatísticas, notificações, sessões) irem direto às linhas certas
-- em vez de varrer tabelas inteiras conforme o histórico cresce.
--
-- Como aplicar: npm run migrar (da sua máquina ou do shell do
-- Render), com a DATABASE_URL do pooler do Supabase. As tabelas são
-- pequenas, então a criação comum (dentro da transação da migration)
-- é rápida; não é preciso CONCURRENTLY.
-- ============================================

-- Necessária para o índice GiST com igualdade em barbeiro_id
-- (já criada na migration 001; repetida aqui por segurança).
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Disponibilidade e agenda do dia: agendamentos ativos de um
-- barbeiro que tocam um período. Índice parcial: só linhas ativas,
-- que são as únicas consultadas na grade.
CREATE INDEX IF NOT EXISTS idx_agendamentos_ativos_barbeiro_periodo
  ON agendamentos (barbeiro_id, inicio, fim)
  WHERE status IN ('confirmado', 'concluido');

-- Estatísticas e listagens por status a partir de uma data.
CREATE INDEX IF NOT EXISTS idx_agendamentos_status_inicio
  ON agendamentos (status, inicio);

-- "Meus agendamentos" e histórico do cliente, mais recentes primeiro.
CREATE INDEX IF NOT EXISTS idx_agendamentos_cliente_inicio_desc
  ON agendamentos (cliente_id, inicio DESC);

-- Bloqueios de um barbeiro (ou da casa) que tocam um período.
-- GiST casa com a consulta de sobreposição tstzrange(inicio, fim) &&
-- tstzrange(...); para agendamentos, o GiST parcial da constraint
-- anti-duplicidade já cumpre esse papel.
CREATE INDEX IF NOT EXISTS idx_bloqueios_barbeiro_periodo_gist
  ON bloqueios USING gist (barbeiro_id, tstzrange(inicio, fim))
  WHERE barbeiro_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bloqueios_globais_periodo_gist
  ON bloqueios USING gist (tstzrange(inicio, fim))
  WHERE barbeiro_id IS NULL;
-- Listagem de bloqueios futuros ordenada por início.
CREATE INDEX IF NOT EXISTS idx_bloqueios_fim_inicio
  ON bloqueios (fim, inicio);

-- Catálogo público ordenado, só ativos.
CREATE INDEX IF NOT EXISTS idx_barbeiros_ativos_ordem
  ON barbeiros (ordem, nome) WHERE ativo = TRUE;
CREATE INDEX IF NOT EXISTS idx_servicos_ativos_ordem
  ON servicos (ordem, nome) WHERE ativo = TRUE;

-- Notificações não lidas do painel, mais recentes primeiro.
CREATE INDEX IF NOT EXISTS idx_notificacoes_nao_lidas
  ON notificacoes (criado_em DESC) WHERE lida = FALSE;

-- Limpeza e validação de sessões de refresh por expiração.
CREATE INDEX IF NOT EXISTS idx_sessoes_refresh_expira
  ON sessoes_refresh (expira_em) WHERE revogada_em IS NULL;

-- Atualiza as estatísticas do planejador para ele usar os índices.
ANALYZE agendamentos;
ANALYZE bloqueios;
ANALYZE barbeiros;
ANALYZE servicos;
ANALYZE notificacoes;
ANALYZE sessoes_refresh;
