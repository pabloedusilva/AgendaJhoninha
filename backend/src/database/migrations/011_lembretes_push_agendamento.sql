-- ============================================
-- Lembretes push de agendamento (1 hora e 10 minutos antes)
-- Migration idempotente: pode rodar mais de uma vez.
--
-- A fila vive no banco, e não em memória: se a API reiniciar ou
-- dormir, o lembrete continua pendente e é processado quando ela
-- acordar. A unicidade por agendamento + tipo impede duplicidade;
-- inicio_agendamento guarda o horário usado no cálculo para uma
-- remarcação futura recalcular a fila sem reenviar o mesmo aviso.
-- RLS sem policy fecha a Data API do Supabase, como nas demais
-- tabelas; somente o backend acessa esta tabela.
-- ============================================

CREATE TABLE IF NOT EXISTS lembretes_push_agendamento (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agendamento_id UUID NOT NULL REFERENCES agendamentos(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN ('lembrete_1_hora', 'lembrete_10_minutos')),
  inicio_agendamento TIMESTAMPTZ NOT NULL,
  enviar_em TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente'
    CHECK (status IN ('pendente', 'processando', 'enviada', 'ignorada', 'cancelada', 'falhou')),
  tentativas INTEGER NOT NULL DEFAULT 0 CHECK (tentativas BETWEEN 0 AND 10),
  proxima_tentativa_em TIMESTAMPTZ,
  processando_desde TIMESTAMPTZ,
  enviada_em TIMESTAMPTZ,
  motivo TEXT CHECK (motivo IS NULL OR char_length(motivo) BETWEEN 1 AND 80),
  ultimo_erro TEXT CHECK (ultimo_erro IS NULL OR char_length(ultimo_erro) BETWEEN 1 AND 120),
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (agendamento_id, tipo),
  CHECK (enviar_em < inicio_agendamento),
  CHECK (
    (status = 'processando' AND processando_desde IS NOT NULL)
    OR (status <> 'processando' AND processando_desde IS NULL)
  ),
  CHECK (
    (status = 'enviada' AND enviada_em IS NOT NULL)
    OR (status <> 'enviada' AND enviada_em IS NULL)
  )
);

-- Busca do processador: somente lembretes devidos e ainda pendentes.
CREATE INDEX IF NOT EXISTS idx_lembretes_push_devidos
  ON lembretes_push_agendamento (enviar_em, proxima_tentativa_em)
  WHERE status = 'pendente';

-- Recuperação de uma execução interrompida no meio do envio.
CREATE INDEX IF NOT EXISTS idx_lembretes_push_processando
  ON lembretes_push_agendamento (processando_desde)
  WHERE status = 'processando';

CREATE INDEX IF NOT EXISTS idx_lembretes_push_agendamento
  ON lembretes_push_agendamento (agendamento_id);

-- Agendamentos futuros que já existiam quando a migration entrou:
-- cria somente os lembretes cuja janela ainda não passou. Quem já
-- está dentro da última hora recebe apenas o reforço de 10 minutos,
-- sem um aviso atrasado duplicando a confirmação já enviada.
INSERT INTO lembretes_push_agendamento (
  agendamento_id, tipo, inicio_agendamento, enviar_em, status, motivo
)
SELECT
  a.id,
  lembrete.tipo,
  a.inicio,
  a.inicio - lembrete.antecedencia,
  CASE WHEN a.inicio - lembrete.antecedencia > now() THEN 'pendente' ELSE 'ignorada' END,
  CASE WHEN a.inicio - lembrete.antecedencia > now() THEN NULL ELSE 'janela_passada' END
FROM agendamentos a
CROSS JOIN (
  VALUES
    ('lembrete_1_hora', INTERVAL '1 hour'),
    ('lembrete_10_minutos', INTERVAL '10 minutes')
) AS lembrete(tipo, antecedencia)
WHERE a.status = 'confirmado'
  AND a.inicio > now()
ON CONFLICT (agendamento_id, tipo) DO NOTHING;

ALTER TABLE lembretes_push_agendamento ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE lembretes_push_agendamento FROM PUBLIC;

DO $$
DECLARE
  papel TEXT;
BEGIN
  FOREACH papel IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = papel) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.lembretes_push_agendamento FROM %I', papel);
    END IF;
  END LOOP;
END $$;
