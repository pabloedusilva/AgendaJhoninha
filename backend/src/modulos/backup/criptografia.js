/**
 * Criptografia autenticada dos backups (AES-256-GCM, biblioteca
 * padrão do Node — nada de criptografia própria).
 *
 * Formato do arquivo: cabeçalho JSON (magic, versão, id da chave,
 * IV único por arquivo) + texto cifrado + tag de autenticação.
 * Arquivo adulterado ou chave errada = erro na descriptografia,
 * nunca dado corrompido silencioso.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

const MAGIC = 'AJBK1'
const TAMANHO_IV = 12
const TAMANHO_TAG = 16

export function sha256(dados) {
  return createHash('sha256').update(dados).digest('hex')
}

export function criptografar(dados, chave, chaveId) {
  const iv = randomBytes(TAMANHO_IV)
  const cifra = createCipheriv('aes-256-gcm', chave, iv)
  const cifrado = Buffer.concat([cifra.update(dados), cifra.final()])
  const cabecalho = Buffer.from(
    JSON.stringify({ magic: MAGIC, versao: 1, chaveId, iv: iv.toString('base64') }),
    'utf8',
  )
  const tamanho = Buffer.alloc(4)
  tamanho.writeUInt32BE(cabecalho.length)
  return Buffer.concat([tamanho, cabecalho, cifrado, cifra.getAuthTag()])
}

export function descriptografar(arquivo, chaves) {
  if (arquivo.length < 4 + TAMANHO_TAG) throw new Error('Arquivo de backup truncado')
  const tamanhoCabecalho = arquivo.readUInt32BE(0)
  const cabecalho = JSON.parse(arquivo.subarray(4, 4 + tamanhoCabecalho).toString('utf8'))
  if (cabecalho.magic !== MAGIC) throw new Error('Arquivo não é um backup criptografado válido')
  const chave = chaves.get(cabecalho.chaveId)
  if (!chave) throw new Error(`Chave de criptografia "${cabecalho.chaveId}" não disponível para restaurar`)
  const tag = arquivo.subarray(arquivo.length - TAMANHO_TAG)
  const cifrado = arquivo.subarray(4 + tamanhoCabecalho, arquivo.length - TAMANHO_TAG)
  const decifra = createDecipheriv('aes-256-gcm', chave, Buffer.from(cabecalho.iv, 'base64'))
  decifra.setAuthTag(tag)
  // final() lança erro se a tag não conferir (adulteração/chave errada).
  return Buffer.concat([decifra.update(cifrado), decifra.final()])
}
