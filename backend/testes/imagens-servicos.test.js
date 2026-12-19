/**
 * Testes das imagens dos serviços.
 *
 * A imagem escolhida na galeria da dashboard precisa chegar ao app
 * do cliente: o backend só grava caminhos da galeria oficial, a
 * listagem pública devolve imagem_url e todo caminho da lista tem
 * arquivo real na pasta global de imagens (frontend/imagens/services/),
 * emitida no build dos dois frontends pelo plugin do Vite.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { IMAGENS_SERVICOS, ehImagemDaGaleria, normalizarFotoProfissional, normalizarImagemServico } from '../src/modulos/catalogo/imagens-servicos.js'
import { formatarBarbeiro, formatarServico } from '../src/modulos/catalogo/catalogo.servico.js'
import { esquemaServico, esquemaAtualizarServico } from '../src/rotas/validacoes.js'

const servicoValido = {
  nome: 'Corte de cabelo',
  precoCentavos: 3500,
  duracaoMinutos: 45,
}

describe('imagens dos serviços', () => {
  it('aceita imagem da galeria ao criar e ao editar', () => {
    const imagem = IMAGENS_SERVICOS[0]
    assert.equal(esquemaServico.parse({ ...servicoValido, imagemUrl: imagem }).imagemUrl, imagem)
    assert.equal(esquemaAtualizarServico.parse({ imagemUrl: imagem }).imagemUrl, imagem)
    // Sem imagem continua válido: o app mostra a imagem padrão.
    assert.equal(esquemaServico.parse(servicoValido).imagemUrl, undefined)
  })

  it('rejeita URL externa, caminho arbitrário e traversal', () => {
    for (const invalida of [
      'https://exemplo.com/foto.jpg',
      'http://169.254.169.254/latest/meta-data',
      '/assets/images/services/../logos/logo.png',
      '/assets/images/services/nao-existe.jpg',
      'javascript:alert(1)',
      '',
    ]) {
      assert.equal(ehImagemDaGaleria(invalida), false, invalida)
      assert.throws(() => esquemaServico.parse({ ...servicoValido, imagemUrl: invalida }), invalida)
      assert.throws(() => esquemaAtualizarServico.parse({ imagemUrl: invalida }), invalida)
    }
  })

  it('normaliza variações legítimas de registros antigos', () => {
    const canonico = '/assets/images/services/servico-barba-preto.webp'
    for (const variante of [
      canonico,
      'assets/images/services/servico-barba-preto.webp',
      './assets/images/services/servico-barba-preto.webp',
      '//assets//images//services//servico-barba-preto.webp',
      `${canonico}?v=2`,
      '/assets/images/services/servico-barba-preto.jpg',
      '/assets/images/services/servico-barba-preto.png',
      `https://agenda-jhoninha-admin.onrender.com${canonico}`,
    ]) {
      assert.equal(normalizarImagemServico(variante), canonico, variante)
      assert.equal(esquemaServico.parse({ ...servicoValido, imagemUrl: variante }).imagemUrl, canonico)
    }
    assert.equal(normalizarImagemServico('https://exemplo.com/foto.jpg'), null)
    assert.equal(normalizarImagemServico(null), null)
  })

  it('listagem pública entrega a imagem_url gravada', () => {
    const servico = formatarServico({
      id: '00000000-0000-4000-8000-000000000001',
      nome: 'Barba',
      descricao: null,
      preco_centavos: 2500,
      duracao_minutos: 30,
      imagem_url: '/assets/images/services/servico-barba-preto.jpg',
      ativo: true,
    })
    assert.equal(servico.imagemUrl, '/assets/images/services/servico-barba-preto.webp')
  })

  it('foto antiga da logo volta como a logo atual, sem 404', () => {
    for (const antiga of [
      '/assets/images/logos/jhoninhadocorte.png',
      '/assets/images/logos/logo.png',
      'assets/images/logos/jhoninhadocorte.png?v=1',
      'https://agenda-jhoninha-admin.onrender.com/assets/images/logos/jhoninhadocorte.png',
    ]) {
      assert.equal(normalizarFotoProfissional(antiga), '/assets/images/logos/logo.webp', antiga)
    }
    // Foto externa cadastrada continua passando como está.
    assert.equal(
      normalizarFotoProfissional('https://exemplo.com/foto.jpg'),
      'https://exemplo.com/foto.jpg',
    )
    const barbeiro = formatarBarbeiro({
      id: '00000000-0000-4000-8000-000000000001',
      nome: 'Jhoninha do Corte',
      especialidade: 'Barbeiro',
      foto_url: '/assets/images/logos/jhoninhadocorte.png',
      ativo: true,
    })
    assert.equal(barbeiro.fotoUrl, '/assets/images/logos/logo.webp')
  })

  it('toda imagem da lista existe na pasta global, e vice-versa', async () => {
    const base = path.dirname(fileURLToPath(import.meta.url))
    // Pasta global única; na transição dos binários, a pasta antiga.
    const pastaGlobal = path.resolve(base, '../../frontend/imagens/services')
    const pastaAntiga = path.resolve(
      base,
      '../../frontend/admin/dashboard/public/assets/images/services',
    )
    const pasta = existsSync(pastaGlobal) ? pastaGlobal : pastaAntiga
    const arquivos = (await readdir(pasta)).filter((nome) => nome.endsWith('.webp')).sort()
    const caminhos = IMAGENS_SERVICOS.map((caminho) => path.basename(caminho)).sort()
    assert.deepEqual(caminhos, arquivos)
  })
})
