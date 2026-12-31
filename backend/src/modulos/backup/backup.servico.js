/**
 * Orquestração do backup: lock → dump → checksum → criptografia →
 * upload confirmado → manifesto → retenção → relatório/alerta.
 *
 * Um backup só é "concluído" depois de enviado E conferido no R2.
 * Qualquer falha no caminho aborta, registra e alerta — nunca é
 * mascarada como sucesso.
 */
import { randomUUID } from 'node:crypto'
import { criptografar, descriptografar, sha256 } from './criptografia.js'
import { gerarDump, versaoPgDump } from './dump-postgres.js'
import { aplicarRetencao } from './retencao.js'

export const VERSAO_SISTEMA_BACKUP = '1.0.0'

function caminhoData(data) {
  const [ano, mes, dia] = data.toISOString().slice(0, 10).split('-')
  return `${ano}/${mes}/${dia}`
}
function carimbo(data) {
  return data.toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19)
}

export async function alertar(config, evento, detalhes) {
  console.error(JSON.stringify({ nivel: 'alerta-backup', evento, ...detalhes }))
  if (!config.BACKUP_ALERTA_WEBHOOK_URL) return
  try {
    await fetch(config.BACKUP_ALERTA_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sistema: 'agenda-jhoninha-backup', evento, ...detalhes, em: new Date().toISOString() }),
      signal: AbortSignal.timeout(10_000),
    })
  } catch { /* alerta é melhor esforço; o erro original já foi registrado */ }
}

/** Lock no próprio R2: impede duas execuções simultâneas (CI + manual). */
async function adquirirLock(armazenamento, id) {
  const existente = await armazenamento.conferir('locks/backup.lock')
  if (existente) {
    const conteudo = JSON.parse((await armazenamento.baixar('locks/backup.lock')).toString('utf8'))
    if (new Date(conteudo.expiraEm) > new Date()) {
      throw new Error(`Já existe um backup em execução (${conteudo.id}, até ${conteudo.expiraEm})`)
    }
  }
  const lock = { id, iniciadoEm: new Date().toISOString(), expiraEm: new Date(Date.now() + 30 * 60_000).toISOString() }
  await armazenamento.enviar('locks/backup.lock', Buffer.from(JSON.stringify(lock)))
  return lock
}

export async function executarBackup(config, dependencias = {}) {
  const armazenamento = dependencias.armazenamento
  if (!armazenamento) throw new Error('armazenamento é obrigatório')
  const gerar = dependencias.gerarDump ?? gerarDump
  const agora = dependencias.agora ?? new Date()
  const id = `${carimbo(agora)}_${randomUUID().slice(0, 8)}`
  const inicio = Date.now()
  let lockAdquirido = false
  try {
    await adquirirLock(armazenamento, id)
    lockAdquirido = true

    const dump = await gerar(config.DATABASE_URL)
    const checksumDump = sha256(dump)
    const chaveAtual = config.chaves.get(config.BACKUP_CHAVE_ID)
    const criptografado = criptografar(dump, chaveAtual, config.BACKUP_CHAVE_ID)
    const checksumArquivo = sha256(criptografado)

    const caminho = `database/full/${caminhoData(agora)}/backup_${id}.dump.enc`
    await armazenamento.enviar(caminho, criptografado, { sha256: checksumArquivo, 'backup-id': id })

    // Validação de verdade: baixa de volta, confere checksum e
    // descriptografa. Só então o backup pode ser "concluído".
    const baixado = await armazenamento.baixar(caminho)
    if (sha256(baixado) !== checksumArquivo) throw new Error('Checksum do arquivo no R2 diverge do enviado')
    const restaurado = descriptografar(baixado, config.chaves)
    if (sha256(restaurado) !== checksumDump) throw new Error('Dump descriptografado diverge do original')

    const manifesto = {
      id,
      criadoEm: agora.toISOString(),
      tipo: 'completo',
      status: 'concluido',
      validado: true,
      versaoSistemaBackup: VERSAO_SISTEMA_BACKUP,
      ferramenta: dependencias.versaoFerramenta ?? (await versaoPgDump().catch(() => 'pg_dump (versão não lida)')),
      bancoOrigem: new URL(config.DATABASE_URL).hostname, // host, sem credenciais
      chaveCriptografiaId: config.BACKUP_CHAVE_ID,
      arquivos: [{ caminho, tamanho: criptografado.length, sha256: checksumArquivo, sha256Original: checksumDump, tamanhoOriginal: dump.length }],
      duracaoMs: Date.now() - inicio,
    }
    const caminhoManifesto = `manifests/${caminhoData(agora)}/manifesto_${id}.json`
    await armazenamento.enviar(caminhoManifesto, Buffer.from(JSON.stringify(manifesto, null, 2)))

    const limpeza = await limparRetencao(config, armazenamento, agora)
    console.log(JSON.stringify({ nivel: 'info', evento: 'backup-concluido', id, tamanho: criptografado.length, duracaoMs: manifesto.duracaoMs, removidosRetencao: limpeza.apagados }))
    return { ...manifesto, caminhoManifesto }
  } catch (erro) {
    await alertar(config, 'backup-falhou', { id, erro: erro.message })
    throw erro
  } finally {
    if (lockAdquirido) await armazenamento.apagar('locks/backup.lock').catch(() => {})
  }
}

export async function listarManifestos(armazenamento) {
  const objetos = await armazenamento.listar('manifests/')
  const manifestos = []
  for (const objeto of objetos.filter((o) => o.chave.endsWith('.json'))) {
    try {
      manifestos.push({ ...JSON.parse((await armazenamento.baixar(objeto.chave)).toString('utf8')), caminhoManifesto: objeto.chave })
    } catch { /* manifesto ilegível não entra na retenção nem é apagado */ }
  }
  return manifestos.sort((a, b) => new Date(b.criadoEm) - new Date(a.criadoEm))
}

async function limparRetencao(config, armazenamento, agora) {
  const manifestos = await listarManifestos(armazenamento)
  const { apagar } = aplicarRetencao(manifestos, {
    diarios: config.BACKUP_RETENCAO_DIARIOS,
    semanais: config.BACKUP_RETENCAO_SEMANAIS,
    mensais: config.BACKUP_RETENCAO_MENSAIS,
    agora,
  })
  // Só apaga se restar pelo menos um backup válido mantido.
  if (manifestos.length - apagar.length < 1) return { apagados: 0 }
  for (const manifesto of apagar) {
    for (const arquivo of manifesto.arquivos ?? []) await armazenamento.apagar(arquivo.caminho)
    await armazenamento.apagar(manifesto.caminhoManifesto)
    console.log(JSON.stringify({ nivel: 'info', evento: 'retencao-removeu', id: manifesto.id }))
  }
  return { apagados: apagar.length }
}

/** Verifica se o último backup válido está dentro do prazo (alerta de ausência). */
export async function verificarUltimoBackup(config, armazenamento, { idadeMaximaHoras = 8 } = {}) {
  const manifestos = await listarManifestos(armazenamento)
  const ultimo = manifestos.find((m) => m.status === 'concluido' && m.validado)
  if (!ultimo) {
    await alertar(config, 'backup-ausente', { motivo: 'nenhum backup válido encontrado' })
    return { ok: false, motivo: 'nenhum backup válido' }
  }
  const idadeHoras = (Date.now() - new Date(ultimo.criadoEm)) / 3_600_000
  if (idadeHoras > idadeMaximaHoras) {
    await alertar(config, 'backup-atrasado', { ultimoId: ultimo.id, idadeHoras: Math.round(idadeHoras) })
    return { ok: false, ultimo, idadeHoras }
  }
  return { ok: true, ultimo, idadeHoras }
}
