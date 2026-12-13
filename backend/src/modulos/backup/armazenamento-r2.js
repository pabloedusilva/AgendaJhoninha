/**
 * Armazenamento externo dos backups no Cloudflare R2 (API S3).
 * Módulo independente das rotinas de backup: só sabe enviar, baixar,
 * listar, conferir e apagar objetos, com retry e backoff.
 */
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3'
import { Upload } from '@aws-sdk/lib-storage'

const esperar = (ms) => new Promise((r) => setTimeout(r, ms))

/** Retry com backoff exponencial e jitter; não repete erro de credencial/permissão. */
export async function comRetry(operacao, { tentativas = 4, baseMs = 500 } = {}) {
  let ultimoErro
  for (let tentativa = 1; tentativa <= tentativas; tentativa += 1) {
    try {
      return await operacao()
    } catch (erro) {
      ultimoErro = erro
      const status = erro?.$metadata?.httpStatusCode
      if (status === 401 || status === 403 || status === 404) throw erro
      if (tentativa === tentativas) break
      await esperar(baseMs * 2 ** (tentativa - 1) + Math.random() * baseMs)
    }
  }
  throw ultimoErro
}

export function criarArmazenamentoR2(config, clienteInjetado) {
  const cliente =
    clienteInjetado ??
    new S3Client({
      region: 'auto',
      endpoint: config.R2_ENDPOINT,
      credentials: {
        accessKeyId: config.R2_ACCESS_KEY_ID,
        secretAccessKey: config.R2_SECRET_ACCESS_KEY,
      },
      requestHandler: { requestTimeout: config.BACKUP_TIMEOUT_MS },
    })
  const bucket = config.R2_BUCKET

  return {
    async enviar(chave, dados, metadados = {}) {
      // Upload multipart para arquivos grandes; confirma só no fim.
      const upload = new Upload({
        client: cliente,
        params: { Bucket: bucket, Key: chave, Body: dados, Metadata: metadados },
        queueSize: 2,
        partSize: 8 * 1024 * 1024,
      })
      await comRetry(() => upload.done())
      // Confirmação real: objeto existe com o tamanho esperado.
      const cabeca = await this.conferir(chave)
      if (!cabeca || cabeca.tamanho !== dados.length) {
        throw new Error(`Upload de ${chave} não confirmado (tamanho divergente)`)
      }
      return cabeca
    },
    async baixar(chave) {
      const resposta = await comRetry(() =>
        cliente.send(new GetObjectCommand({ Bucket: bucket, Key: chave })),
      )
      const partes = []
      for await (const parte of resposta.Body) partes.push(parte)
      return Buffer.concat(partes)
    },
    async conferir(chave) {
      try {
        const r = await cliente.send(new HeadObjectCommand({ Bucket: bucket, Key: chave }))
        return { tamanho: r.ContentLength, metadados: r.Metadata ?? {} }
      } catch (erro) {
        if (erro?.$metadata?.httpStatusCode === 404 || erro?.name === 'NotFound') return null
        throw erro
      }
    },
    async listar(prefixo) {
      const objetos = []
      let token
      do {
        const r = await comRetry(() =>
          cliente.send(
            new ListObjectsV2Command({ Bucket: bucket, Prefix: prefixo, ContinuationToken: token }),
          ),
        )
        for (const o of r.Contents ?? []) objetos.push({ chave: o.Key, tamanho: o.Size, modificadoEm: o.LastModified })
        token = r.IsTruncated ? r.NextContinuationToken : undefined
      } while (token)
      return objetos
    },
    async apagar(chave) {
      await comRetry(() => cliente.send(new DeleteObjectCommand({ Bucket: bucket, Key: chave })))
    },
  }
}
