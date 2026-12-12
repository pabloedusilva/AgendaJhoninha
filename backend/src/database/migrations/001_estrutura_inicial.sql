-- ============================================
-- Agenda Jhoninha - Estrutura inicial
-- Migration idempotente: pode rodar mais de uma vez.
-- Instantes em timestamptz (UTC); operação em America/Sao_Paulo.
-- ============================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Administradores do painel (área privada)
CREATE TABLE IF NOT EXISTS administradores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nome TEXT NOT NULL,
  usuario TEXT NOT NULL UNIQUE,
  senha_hash TEXT NOT NULL,
  papel TEXT NOT NULL DEFAULT 'admin' CHECK (papel IN ('admin')),
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Sessões de refresh token (somente o hash é guardado)
CREATE TABLE IF NOT EXISTS sessoes_refresh (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  administrador_id UUID NOT NULL REFERENCES administradores(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expira_em TIMESTAMPTZ NOT NULL,
  revogada_em TIMESTAMPTZ,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sessoes_refresh_admin ON sessoes_refresh (administrador_id);

-- Barbeiros (equipe)
CREATE TABLE IF NOT EXISTS barbeiros (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nome TEXT NOT NULL,
  especialidade TEXT NOT NULL DEFAULT 'Barbeiro',
  foto_url TEXT,
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  ordem INTEGER NOT NULL DEFAULT 0,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Serviços oferecidos
CREATE TABLE IF NOT EXISTS servicos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nome TEXT NOT NULL,
  descricao TEXT,
  preco_centavos INTEGER NOT NULL CHECK (preco_centavos >= 0),
  duracao_minutos INTEGER NOT NULL CHECK (duracao_minutos BETWEEN 5 AND 480),
  imagem_url TEXT,
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  ordem INTEGER NOT NULL DEFAULT 0,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Horários de funcionamento por barbeiro e dia da semana
-- dia_semana: 0 = domingo ... 6 = sábado. Vários períodos por dia
-- (ex.: manhã e tarde) são linhas separadas.
CREATE TABLE IF NOT EXISTS horarios_funcionamento (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  barbeiro_id UUID NOT NULL REFERENCES barbeiros(id) ON DELETE CASCADE,
  dia_semana SMALLINT NOT NULL CHECK (dia_semana BETWEEN 0 AND 6),
  abre TIME NOT NULL,
  fecha TIME NOT NULL,
  CHECK (fecha > abre),
  UNIQUE (barbeiro_id, dia_semana, abre)
);

-- Bloqueios pontuais: folgas, feriados, compromissos
CREATE TABLE IF NOT EXISTS bloqueios (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  barbeiro_id UUID REFERENCES barbeiros(id) ON DELETE CASCADE,
  inicio TIMESTAMPTZ NOT NULL,
  fim TIMESTAMPTZ NOT NULL,
  motivo TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (fim > inicio)
);
CREATE INDEX IF NOT EXISTS idx_bloqueios_periodo ON bloqueios (inicio, fim);

-- Clientes identificados pelo telefone (sem senha)
CREATE TABLE IF NOT EXISTS clientes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nome TEXT NOT NULL,
  telefone TEXT NOT NULL UNIQUE,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Agendamentos.
-- A constraint de exclusão é a garantia final contra duplicidade:
-- o próprio banco recusa dois agendamentos ativos que se sobreponham
-- para o mesmo barbeiro, mesmo com requisições simultâneas.
CREATE TABLE IF NOT EXISTS agendamentos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  barbeiro_id UUID NOT NULL REFERENCES barbeiros(id),
  servico_id UUID NOT NULL REFERENCES servicos(id),
  cliente_id UUID NOT NULL REFERENCES clientes(id),
  inicio TIMESTAMPTZ NOT NULL,
  fim TIMESTAMPTZ NOT NULL,
  preco_centavos INTEGER NOT NULL CHECK (preco_centavos >= 0),
  status TEXT NOT NULL DEFAULT 'confirmado'
    CHECK (status IN ('confirmado', 'concluido', 'cancelado', 'faltou')),
  observacoes TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (fim > inicio),
  CONSTRAINT agendamentos_sem_sobreposicao
    EXCLUDE USING gist (
      barbeiro_id WITH =,
      tstzrange(inicio, fim) WITH &&
    ) WHERE (status IN ('confirmado', 'concluido'))
);
CREATE INDEX IF NOT EXISTS idx_agendamentos_inicio ON agendamentos (inicio);
CREATE INDEX IF NOT EXISTS idx_agendamentos_cliente ON agendamentos (cliente_id, inicio);
CREATE INDEX IF NOT EXISTS idx_agendamentos_barbeiro ON agendamentos (barbeiro_id, inicio);

-- Perfil/configurações da barbearia (chave -> JSON)
CREATE TABLE IF NOT EXISTS configuracoes (
  chave TEXT PRIMARY KEY,
  valor JSONB NOT NULL,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Notificações internas do painel
CREATE TABLE IF NOT EXISTS notificacoes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo TEXT NOT NULL,
  titulo TEXT NOT NULL,
  mensagem TEXT NOT NULL,
  agendamento_id UUID REFERENCES agendamentos(id) ON DELETE SET NULL,
  lida BOOLEAN NOT NULL DEFAULT FALSE,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notificacoes_criado ON notificacoes (criado_em DESC);
