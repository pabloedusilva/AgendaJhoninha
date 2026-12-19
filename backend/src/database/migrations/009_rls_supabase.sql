-- ============================================
-- Proteção das tabelas contra a Data API do Supabase
-- Migration idempotente: pode rodar mais de uma vez.
--
-- A API conecta direto no PostgreSQL como dona das tabelas e não
-- usa PostgREST. Habilitar RLS sem criar policy fecha o acesso
-- pelas chaves anon/authenticated, sem mudar o backend. Não usar
-- FORCE ROW LEVEL SECURITY: o dono precisa continuar operando.
-- ============================================

DO $$
DECLARE
  tabela TEXT;
  papel TEXT;
BEGIN
  FOREACH tabela IN ARRAY ARRAY[
    'administradores', 'familias_sessao', 'sessoes_refresh',
    'barbeiros', 'fotos_barbeiros', 'servicos',
    'horarios_funcionamento', 'bloqueios', 'clientes',
    'agendamentos', 'configuracoes', 'notificacoes',
    'inscricoes_push', '_migrations'
  ] LOOP
    IF to_regclass(format('public.%I', tabela)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tabela);
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', tabela);
      FOREACH papel IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = papel) THEN
          EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', tabela, papel);
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  -- Tabelas futuras criadas pelo mesmo papel também nascem sem
  -- concessão automática para a Data API.
  FOREACH papel IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = papel) THEN
      EXECUTE format(
        'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I',
        papel
      );
    END IF;
  END LOOP;
END $$;
