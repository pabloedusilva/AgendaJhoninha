/**
 * Testes do sistema de backup: criptografia, retenção, retry,
 * orquestração com armazenamento falso e proteção de arquivos.
 * Nenhum teste toca R2 ou banco reais.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { criptografar, descriptografar, sha256 } from '../src/modulos/backup/criptografia.js'
import { aplicarRetencao } from '../src/modulos/backup/retencao.js'
import { comRetry } from '../src/modulos/backup/armazenamento-r2.js'
import { executarBackup, verificarUltimoBackup } from '../src/modulos/backup/backup.servico.js'
import { protegerArquivos } from '../src/modulos/backup/arquivos.js'

const chave = randomBytes(32)
const chaves = new Map([['v1', chave]])
const config = {
  DATABASE_URL: 'postgres://usuario:senha@db.exemplo.supabase.co:5432/postgres',
  BACKUP_CHAVE_ID: 'v1',
  chaves,
  BACKUP_RETENCAO_DIARIOS: 30,
  BACKUP_RETENCAO_SEMANAIS: 8,
  BACKUP_RETENCAO_MENSAIS: 12,
}

function armazenamentoFalso() {
  const objetos = new Map()
  return {
    objetos,
    async enviar(caminho, dados) { objetos.set(caminho, Buffer.from(dados)); return { tamanho: dados.length } },
    async baixar(caminho) {
      if (!objetos.has(caminho)) { const e = new Error('não encontrado'); e.$metadata = { httpStatusCode: 404 }; throw e }
      return objetos.get(caminho)
    },
    async conferir(caminho) { return objetos.has(caminho) ? { tamanho: objetos.get(caminho).length, metadados: {} } : null },
    async listar(prefixo) {
      return [...objetos.keys()].filter((c) => c.startsWith(prefixo)).map((c) => ({ chave: c, tamanho: objetos.get(c).length }))
    },
    async apagar(caminho) { objetos.delete(caminho) },
  }
}
const dumpFalso = async () => Buffer.concat([Buffer.from('PGDMP'), randomBytes(4096)])

describe('criptografia AES-256-GCM', () => {
  it('criptografa e descriptografa o conteúdo original', () => {
    const original = Buffer.from('dados do banco '.repeat(500))
    assert.deepEqual(descriptografar(criptografar(original, chave, 'v1'), chaves), original)
  })
  it('rejeita arquivo adulterado', () => {
    const arquivo = criptografar(Buffer.from('segredo'), chave, 'v1')
    arquivo[arquivo.length - 20] ^= 0xff
    assert.throws(() => descriptografar(arquivo, chaves))
  })
  it('rejeita chave errada e chave desconhecida', () => {
    const arquivo = criptografar(Buffer.from('segredo'), chave, 'v1')
    assert.throws(() => descriptografar(arquivo, new Map([['v1', randomBytes(32)]])))
    assert.throws(() => descriptografar(arquivo, new Map()))
  })
  it('IV único: mesmo conteúdo gera arquivos diferentes', () => {
    const dados = Buffer.from('igual')
    assert.notEqual(sha256(criptografar(dados, chave, 'v1')), sha256(criptografar(dados, chave, 'v1')))
  })
})

describe('retenção', () => {
  const manifesto = (diasAtras, agora) => ({
    id: `b${diasAtras}`,
    criadoEm: new Date(agora - diasAtras * 86_400_000).toISOString(),
    status: 'concluido', validado: true, arquivos: [],
  })
  it('mantém diários recentes, semanais e mensais; apaga o resto', () => {
    const agora = new Date('2026-12-13T12:00:00Z')
    const lista = [0, 1, 10, 29, 40, 50, 90, 200, 400].map((d) => manifesto(d, agora))
    const { manter, apagar } = aplicarRetencao(lista, { agora })
    assert.ok(manter.some((m) => m.id === 'b0'))
    assert.ok(manter.some((m) => m.id === 'b29'))
    assert.ok(apagar.some((m) => m.id === 'b400'))
    assert.equal(manter.length + apagar.length, lista.length)
  })
  it('nunca apaga o backup válido mais recente', () => {
    const agora = new Date('2026-12-13T12:00:00Z')
    const { apagar } = aplicarRetencao([manifesto(500, agora)], { agora, diarios: 1, semanais: 0, mensais: 0 })
    assert.equal(apagar.length, 0)
  })
})

describe('retry', () => {
  it('repete falha transitória e conclui', async () => {
    let tentativas = 0
    const r = await comRetry(async () => { tentativas += 1; if (tentativas < 3) throw new Error('rede'); return 'ok' }, { baseMs: 1 })
    assert.equal(r, 'ok')
  })
  it('não repete erro de credencial (403)', async () => {
    let tentativas = 0
    await assert.rejects(comRetry(async () => {
      tentativas += 1
      const e = new Error('proibido'); e.$metadata = { httpStatusCode: 403 }; throw e
    }, { baseMs: 1 }))
    assert.equal(tentativas, 1)
  })
})

describe('orquestração do backup', () => {
  it('gera, criptografa, envia, valida e grava manifesto concluído', async () => {
    const armazenamento = armazenamentoFalso()
    const manifesto = await executarBackup(config, { armazenamento, gerarDump: dumpFalso, versaoFerramenta: 'pg_dump teste' })
    assert.equal(manifesto.status, 'concluido')
    assert.equal(manifesto.validado, true)
    assert.ok(armazenamento.objetos.has(manifesto.arquivos[0].caminho))
    assert.ok(armazenamento.objetos.has(manifesto.caminhoManifesto))
    assert.equal(await armazenamento.conferir('locks/backup.lock'), null)
    // O arquivo no "R2" está criptografado, não é o dump puro.
    const guardado = armazenamento.objetos.get(manifesto.arquivos[0].caminho)
    assert.notEqual(guardado.subarray(0, 5).toString('latin1'), 'PGDMP')
  })
  it('falha no dump não grava manifesto concluído e libera o lock', async () => {
    const armazenamento = armazenamentoFalso()
    await assert.rejects(executarBackup(config, {
      armazenamento,
      gerarDump: async () => { throw new Error('banco indisponível') },
    }))
    assert.equal([...armazenamento.objetos.keys()].filter((c) => c.startsWith('manifests/')).length, 0)
    assert.equal(await armazenamento.conferir('locks/backup.lock'), null)
  })
  it('impede duas execuções simultâneas pelo lock', async () => {
    const armazenamento = armazenamentoFalso()
    await armazenamento.enviar('locks/backup.lock', Buffer.from(JSON.stringify({
      id: 'outro', expiraEm: new Date(Date.now() + 60_000).toISOString(),
    })))
    await assert.rejects(executarBackup(config, { armazenamento, gerarDump: dumpFalso }), /em execução/)
  })
  it('verificação detecta ausência e backup recente', async () => {
    const armazenamento = armazenamentoFalso()
    assert.equal((await verificarUltimoBackup(config, armazenamento)).ok, false)
    await executarBackup(config, { armazenamento, gerarDump: dumpFalso, versaoFerramenta: 'teste' })
    assert.equal((await verificarUltimoBackup(config, armazenamento)).ok, true)
  })
})

describe('proteção de arquivos (imagens por URL)', () => {
  it('copia imagem nova, pula inalterada e registra falha sem abortar', async () => {
    const armazenamento = armazenamentoFalso()
    const referencias = [
      { origem: 'barbeiros', registro: '1', url: 'https://exemplo.com/foto.jpg' },
      { origem: 'servicos', registro: '2', url: 'https://exemplo.com/quebrada.jpg' },
    ]
    const baixarUrl = async (url) => {
      if (url.includes('quebrada')) throw new Error('HTTP 404')
      return { dados: Buffer.from('imagem'), tipo: 'image/jpeg' }
    }
    const primeira = await protegerArquivos(config, armazenamento, { coletarUrls: async () => referencias, baixarUrl })
    assert.equal(primeira.copiados, 1)
    assert.equal(primeira.falhas.length, 1)
    const segunda = await protegerArquivos(config, armazenamento, { coletarUrls: async () => referencias, baixarUrl })
    assert.equal(segunda.inalterados, 1)
    assert.equal(segunda.copiados, 0)
  })
})
