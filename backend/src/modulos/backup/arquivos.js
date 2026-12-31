/**
 * Proteção dos arquivos/imagens referenciados pelo banco.
 *
 * Realidade atual do AgendaJhoninha: a foto enviada do profissional
 * mora no próprio banco (fotos_barbeiros) e já vai no dump; o que
 * continua fora são URLs externas antigas (foto_url) e as imagens
 * de serviços da galeria (imagem_url). Se o hospedeiro dessas imagens
 * sumir, o banco continua apontando para o vazio. Por isso o
 * backup baixa uma cópia de cada imagem referenciada para o R2,
 * pulando as que não mudaram (comparação por SHA-256 com o
 * inventário anterior). Nunca apaga nada da origem.
 */
import pg from 'pg'
import { criptografar, sha256 } from './criptografia.js'

export async function coletarUrlsImagens(databaseUrl) {
  const cliente = new pg.Client({ connectionString: databaseUrl, ssl: { rejectUnauthorized: false } })
  await cliente.connect()
  try {
    const { rows } = await cliente.query(
      `SELECT 'barbeiros' AS origem, id::text AS registro, foto_url AS url FROM barbeiros WHERE foto_url IS NOT NULL AND foto_url <> ''
       UNION ALL
       SELECT 'servicos', id::text, imagem_url FROM servicos WHERE imagem_url IS NOT NULL AND imagem_url <> ''`,
    )
    return rows
  } finally {
    await cliente.end()
  }
}

export async function protegerArquivos(config, armazenamento, dependencias = {}) {
  const coletar = dependencias.coletarUrls ?? (() => coletarUrlsImagens(config.DATABASE_URL))
  const baixarUrl = dependencias.baixarUrl ?? (async (url) => {
    const resposta = await fetch(url, { signal: AbortSignal.timeout(30_000) })
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`)
    return { dados: Buffer.from(await resposta.arrayBuffer()), tipo: resposta.headers.get('content-type') }
  })

  let inventarioAnterior = {}
  const anterior = await armazenamento.conferir('storage/ultimo-inventario.json')
  if (anterior) {
    try { inventarioAnterior = JSON.parse((await armazenamento.baixar('storage/ultimo-inventario.json')).toString('utf8')) } catch { inventarioAnterior = {} }
  }

  const referencias = await coletar()
  const inventario = {}
  const resultado = { total: referencias.length, copiados: 0, inalterados: 0, falhas: [] }
  const chaveAtual = config.chaves.get(config.BACKUP_CHAVE_ID)

  for (const referencia of referencias) {
    const identificador = `${referencia.origem}/${referencia.registro}`
    try {
      if (!referencia.url.startsWith('https://')) throw new Error('URL não é HTTPS')
      const { dados, tipo } = await baixarUrl(referencia.url)
      const hash = sha256(dados)
      inventario[identificador] = { url: referencia.url, sha256: hash, tamanho: dados.length, tipo }
      if (inventarioAnterior[identificador]?.sha256 === hash) { resultado.inalterados += 1; continue }
      const caminho = `storage/${identificador}/${hash.slice(0, 16)}.enc`
      await armazenamento.enviar(caminho, criptografar(dados, chaveAtual, config.BACKUP_CHAVE_ID), { sha256: hash })
      inventario[identificador].caminho = caminho
      resultado.copiados += 1
    } catch (erro) {
      resultado.falhas.push({ identificador, erro: erro.message })
    }
  }
  await armazenamento.enviar('storage/ultimo-inventario.json', Buffer.from(JSON.stringify(inventario, null, 2)))
  return resultado
}
