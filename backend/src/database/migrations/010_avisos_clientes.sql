-- ============================================
-- Avisos exibidos aos clientes ao abrir o app
-- Migration idempotente: pode rodar mais de uma vez.
--
-- As datas são datas locais da barbearia (America/Sao_Paulo), sem
-- hora: o aviso vale o dia inteiro escolhido. O modo "periodo"
-- usa data_inicio/data_fim; o modo "dias_especificos" usa a lista
-- de datas avulsas. RLS sem policy fecha a Data API do Supabase,
-- como nas demais tabelas; só o backend acessa.
-- ============================================

CREATE TABLE IF NOT EXISTS avisos_clientes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  titulo TEXT NOT NULL CHECK (char_length(btrim(titulo)) BETWEEN 2 AND 80),
  descricao TEXT NOT NULL CHECK (char_length(btrim(descricao)) BETWEEN 2 AND 500),
  modo_exibicao TEXT NOT NULL DEFAULT 'periodo'
    CHECK (modo_exibicao IN ('periodo', 'dias_especificos')),
  data_inicio DATE,
  data_fim DATE,
  datas_especificas DATE[] NOT NULL DEFAULT '{}',
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (modo_exibicao = 'periodo' AND data_inicio IS NOT NULL
      AND data_fim IS NOT NULL AND data_fim >= data_inicio)
    OR
    (modo_exibicao = 'dias_especificos'
      AND cardinality(datas_especificas) BETWEEN 1 AND 62)
  )
);

-- Consulta pública: só avisos ativos e vigentes no dia.
CREATE INDEX IF NOT EXISTS idx_avisos_clientes_vigencia
  ON avisos_clientes (ativo, data_inicio, data_fim);

ALTER TABLE avisos_clientes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE avisos_clientes FROM PUBLIC;

DO $$
DECLARE
  papel TEXT;
BEGIN
  FOREACH papel IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = papel) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.avisos_clientes FROM %I', papel);
    END IF;
  END LOOP;
END $$;
