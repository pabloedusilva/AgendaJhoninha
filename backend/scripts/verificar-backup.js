/**
 * Verifica o backup válido mais recente no R2.
 * Uso: npm run verificar-backup -- --max-hours=8
 *
 * Não aprova só pela idade: baixa o arquivo, confere o checksum
 * criptografado, descriptografa com a chave configurada e confere
 * o checksum do dump original registrado no manifesto.
 */
import { carregarConfigBackup } from '../src/modulos/backup/config.js'
import { criarArmazenamentoR2 } from '../src/modulos/backup/armazenamento-r2.js'
import { listarManifestos, verificarUltimoBackup } from '../src/modulos/backup/backup.servico.js'
import { descriptografar, sha256 } from '../src/modulos/backup/criptografia.js'

function idadeMaximaHoras() {
  const indice = process.argv.findIndex((arg) => arg === '--max-hours' || arg.startsWith('--max-hours='))
  if (indice === -1) return 8
  const bruto = process.argv[indice].includes('=')
    ? process.argv[indice].split('=')[1]
    : process.argv[indice + 1]
  const horas = Number(bruto)
  if (!Number.isFinite(horas) || horas <= 0) throw new Error('--max-hours deve ser um número positivo.')
  return horas
}

try {
  const config = carregarConfigBackup()
  const armazenamento = criarArmazenamentoR2(config)
  const resultado = await verificarUltimoBackup(config, armazenamento, {
    idadeMaximaHoras: idadeMaximaHoras(),
  })
  if (!resultado.ok) throw new Error(`Backup não está válido/atualizado: ${resultado.motivo ?? 'atrasado'}.`)

  const manifestos = await listarManifestos(armazenamento)
  const ultimo = manifestos.find((m) => m.status === 'concluido' && m.validado)
  const arquivo = ultimo?.arquivos?.[0]
  if (!arquivo?.caminho || !arquivo.sha256 || !arquivo.sha256Original) {
    throw new Error('Manifesto do último backup não traz caminho e checksums completos.')
  }
  const criptografado = await armazenamento.baixar(arquivo.caminho)
  if (sha256(criptografado) !== arquivo.sha256) throw new Error('Checksum do arquivo criptografado diverge.')
  const dump = descriptografar(criptografado, config.chaves)
  if (sha256(dump) !== arquivo.sha256Original) throw new Error('Checksum do dump descriptografado diverge.')
  console.log(`Backup ${ultimo.id} válido, atualizado e descriptografável.`)
} catch (erro) {
  console.error(`Verificação de backup falhou: ${erro.message}`)
  process.exit(1)
}
