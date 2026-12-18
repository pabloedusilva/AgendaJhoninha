/**
 * Teste de integração da troca da foto do profissional contra
 * PostgreSQL REAL: trocar a foto enviada substitui a linha única
 * do barbeiro — a imagem antiga sai do banco na mesma transação,
 * sem acumular versão anterior nem somar os bytes das duas.
 *
 * Só roda quando FOTO_TESTE_INTEGRACAO=1 e DATABASE_URL aponta
 * para um banco descartável de teste (nunca produção):
 *
 *   FOTO_TESTE_INTEGRACAO=1 \
 *   DATABASE_URL=postgresql://.../banco_descartavel \
 *   JWT_SECRET=segredo-de-teste-com-mais-de-32-caracteres \
 *   node --test testes/foto-barbeiro-integracao.test.js
 */
import { describe, it, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { pool, consultar } from '../src/database/conexao.js'
import {
  removerFotoBarbeiro,
  salvarFotoBarbeiro,
} from '../src/modulos/catalogo/foto-barbeiro.js'

const INTEGRACAO = process.env.FOTO_TESTE_INTEGRACAO === '1'

async function imagemTeste(cor) {
  return sharp({
    create: { width: 900, height: 900, channels: 3, background: cor },
  })
    .jpeg()
    .toBuffer()
}

async function estadoFoto(barbeiroId) {
  const { rows } = await consultar(
    `SELECT COUNT(*)::int AS linhas,
            COALESCE(SUM(tamanho_bytes + tamanho_miniatura_bytes), 0)::bigint AS bytes,
            MAX(checksum) AS checksum
       FROM fotos_barbeiros
      WHERE barbeiro_id = $1`,
    [barbeiroId],
  )
  return { linhas: rows[0].linhas, bytes: Number(rows[0].bytes), checksum: rows[0].checksum }
}

describe(
  'troca da foto do profissional no banco',
  { skip: !INTEGRACAO && 'defina FOTO_TESTE_INTEGRACAO=1 com banco descartável' },
  () => {
    let barbeiroId

    before(async () => {
      const pasta = join(dirname(fileURLToPath(import.meta.url)), '../src/database/migrations')
      const arquivos = (await readdir(pasta)).filter((nome) => nome.endsWith('.sql')).sort()
      for (const arquivo of arquivos) {
        await pool.query(await readFile(join(pasta, arquivo), 'utf8'))
      }
      await consultar('TRUNCATE fotos_barbeiros, barbeiros RESTART IDENTITY CASCADE')
      const { rows } = await consultar(
        `INSERT INTO barbeiros (nome, especialidade, foto_url)
         VALUES ('Barbeiro Teste', 'Barbeiro', 'https://exemplo.com/antiga.jpg')
         RETURNING id`,
      )
      barbeiroId = rows[0].id
    })

    after(async () => {
      await pool.end()
    })

    it('trocar a foto remove a antiga: continua uma linha e só os bytes novos', async () => {
      const primeira = await salvarFotoBarbeiro(
        barbeiroId,
        await imagemTeste({ r: 180, g: 140, b: 60 }),
      )
      const antes = await estadoFoto(barbeiroId)
      assert.equal(antes.linhas, 1)
      assert.equal(antes.bytes, primeira.tamanhoBytes + primeira.tamanhoMiniaturaBytes)

      const segunda = await salvarFotoBarbeiro(
        barbeiroId,
        await imagemTeste({ r: 30, g: 60, b: 160 }),
      )
      const depois = await estadoFoto(barbeiroId)

      // Uma linha só, checksum da foto nova e bytes só dela: a
      // antiga não ficou guardada em nenhuma versão.
      assert.equal(depois.linhas, 1)
      assert.notEqual(depois.checksum, antes.checksum)
      assert.equal(depois.bytes, segunda.tamanhoBytes + segunda.tamanhoMiniaturaBytes)
      assert.notEqual(depois.bytes, antes.bytes + segunda.tamanhoBytes)

      const { rows } = await consultar('SELECT foto_url FROM barbeiros WHERE id = $1', [
        barbeiroId,
      ])
      assert.equal(rows[0].foto_url, null)
    })

    it('"sem imagem" apaga a foto enviada do banco', async () => {
      await removerFotoBarbeiro(barbeiroId)
      const estado = await estadoFoto(barbeiroId)
      assert.equal(estado.linhas, 0)
      assert.equal(estado.bytes, 0)
    })
  },
)
