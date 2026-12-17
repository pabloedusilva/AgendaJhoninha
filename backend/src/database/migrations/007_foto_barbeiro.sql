-- ============================================
-- Foto enviada do profissional (upload da dashboard)
-- Migration idempotente: pode rodar mais de uma vez.
--
-- A foto vive no próprio PostgreSQL porque a barbearia tem poucos
-- profissionais e o arquivo já chega aqui reprocessado pelo
-- backend: WebP quadrado de no máximo 800x800 e 300 kB, mais uma
-- miniatura de 256x256 e 60 kB. Uma foto por barbeiro (a chave é o
-- próprio barbeiro): trocar a foto substitui a linha, sem acumular
-- arquivo antigo. Os CHECKs são a última trava contra qualquer
-- escrita fora do serviço de upload encher o banco.
-- ============================================

CREATE TABLE IF NOT EXISTS fotos_barbeiros (
  barbeiro_id UUID PRIMARY KEY REFERENCES barbeiros(id) ON DELETE CASCADE,
  conteudo BYTEA NOT NULL,
  miniatura BYTEA NOT NULL,
  tipo_mime TEXT NOT NULL DEFAULT 'image/webp' CHECK (tipo_mime = 'image/webp'),
  largura INTEGER NOT NULL CHECK (largura BETWEEN 1 AND 800),
  altura INTEGER NOT NULL CHECK (altura BETWEEN 1 AND 800),
  tamanho_bytes INTEGER NOT NULL CHECK (tamanho_bytes BETWEEN 1 AND 307200),
  tamanho_miniatura_bytes INTEGER NOT NULL CHECK (tamanho_miniatura_bytes BETWEEN 1 AND 61440),
  checksum TEXT NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (octet_length(conteudo) = tamanho_bytes),
  CHECK (octet_length(miniatura) = tamanho_miniatura_bytes)
);

COMMENT ON TABLE fotos_barbeiros IS
  'Foto do profissional enviada pela dashboard, reprocessada em WebP limitado; uma por barbeiro.';
