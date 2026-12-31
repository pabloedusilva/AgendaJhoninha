/**
 * Testes do upload da foto do profissional.
 *
 * A foto do celular só entra no banco reprocessada: tipo real pelos
 * bytes, dimensões com teto, WebP quadrado limitado e sem EXIF.
 * Arquivo disfarçado (SVG/HTML com nome de imagem), foto animada e
 * imagem-bomba precisam ser recusados antes de qualquer gravação.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {
  LIMITE_FOTO_BYTES,
  LIMITE_MINIATURA_BYTES,
  LIMITE_UPLOAD_BYTES,
  formatoRealDaFoto,
  processarFotoBarbeiro,
} from '../src/modulos/catalogo/foto-barbeiro.js'
import { formatarBarbeiro } from '../src/modulos/catalogo/catalogo.servico.js'
import { esquemaAtualizarBarbeiro } from '../src/rotas/validacoes.js'

async function imagemTeste({ largura = 1200, altura = 900, formato = 'jpeg' } = {}) {
  const base = sharp({
    create: {
      width: largura,
      height: altura,
      channels: 3,
      background: { r: 180, g: 140, b: 60 },
    },
  })
  return formato === 'png' ? base.png().toBuffer() : base.jpeg().toBuffer()
}

describe('foto do profissional', () => {
  it('reprocessa JPEG do aparelho em WebP quadrado limitado, com miniatura', async () => {
    const foto = await processarFotoBarbeiro(await imagemTeste())
    assert.equal(formatoRealDaFoto(foto.conteudo), 'webp')
    assert.equal(formatoRealDaFoto(foto.miniatura), 'webp')
    assert.ok(foto.conteudo.length <= LIMITE_FOTO_BYTES)
    assert.ok(foto.miniatura.length <= LIMITE_MINIATURA_BYTES)
    const metadados = await sharp(foto.conteudo).metadata()
    assert.equal(metadados.width, 800)
    assert.equal(metadados.height, 800)
    assert.match(foto.checksum, /^[0-9a-f]{64}$/)
  })

  it('remove EXIF e localização da foto original', async () => {
    const comExif = await sharp({
      create: { width: 400, height: 400, channels: 3, background: { r: 20, g: 20, b: 20 } },
    })
      .jpeg()
      .withMetadata({ exif: { IFD0: { Copyright: 'teste' } } })
      .toBuffer()
    const foto = await processarFotoBarbeiro(comExif)
    const metadados = await sharp(foto.conteudo).metadata()
    assert.equal(metadados.exif, undefined)
  })

  it('recusa SVG, HTML e script disfarçados de imagem', async () => {
    for (const disfarce of [
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      Buffer.from('<!doctype html><html><body>oi</body></html>'),
      Buffer.from('<?php system($_GET["x"]); ?>'),
      Buffer.alloc(0),
    ]) {
      assert.equal(formatoRealDaFoto(disfarce), null)
      await assert.rejects(() => processarFotoBarbeiro(disfarce), /Formato não aceito|Escolha uma foto/)
    }
  })

  it('recusa assinatura válida com conteúdo corrompido', async () => {
    const corrompido = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      Buffer.alloc(200, 7),
    ])
    assert.equal(formatoRealDaFoto(corrompido), 'jpeg')
    await assert.rejects(() => processarFotoBarbeiro(corrompido), /Não foi possível/)
  })

  it('aplica teto de tamanho do envio e de dimensões', async () => {
    await assert.rejects(
      () => processarFotoBarbeiro(Buffer.alloc(LIMITE_UPLOAD_BYTES + 1)),
      /passa de 5 MB/,
    )
    const pequena = await imagemTeste({ largura: 32, altura: 32 })
    await assert.rejects(() => processarFotoBarbeiro(pequena), /pequena demais/)
  })

  it('formatarBarbeiro prioriza foto enviada e marca sem-imagem', () => {
    const base = {
      id: '00000000-0000-4000-8000-000000000001',
      nome: 'Jhoninha',
      especialidade: 'Barbeiro',
      ativo: true,
    }
    const enviada = formatarBarbeiro({
      ...base,
      foto_url: 'https://exemplo.com/antiga.jpg',
      foto_checksum: 'a'.repeat(64),
    })
    assert.equal(enviada.fotoOrigem, 'enviada')
    assert.equal(
      enviada.fotoUrl,
      `/api/publico/barbeiros/${base.id}/foto?v=${'a'.repeat(16)}`,
    )

    const externa = formatarBarbeiro({ ...base, foto_url: 'https://exemplo.com/foto.jpg' })
    assert.equal(externa.fotoOrigem, 'externa')
    assert.equal(externa.fotoUrl, 'https://exemplo.com/foto.jpg')

    const semImagem = formatarBarbeiro({ ...base, foto_url: null })
    assert.equal(semImagem.fotoOrigem, 'sem-imagem')
    assert.equal(semImagem.fotoUrl, undefined)
  })

  it('atualização aceita fotoUrl null como sem imagem e recusa esquema estranho', () => {
    assert.equal(esquemaAtualizarBarbeiro.parse({ fotoUrl: null }).fotoUrl, null)
    assert.throws(() => esquemaAtualizarBarbeiro.parse({ fotoUrl: 'javascript:alert(1)' }))
    assert.throws(() =>
      esquemaAtualizarBarbeiro.parse({ fotoUrl: 'https://usuario:senha@exemplo.com/f.jpg' }),
    )
  })
})
