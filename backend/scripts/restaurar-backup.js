/**
 * Restaura um backup validado do R2.
 * Uso: DATABASE_URL_RESTAURACAO=... npm run restaurar-backup
 *      DATABASE_URL_RESTAURACAO=... npm run restaurar-backup -- --id=<id>
 *
 * O destino é sempre explícito, nunca cai para DATABASE_URL. A
 * confirmação exige digitar o host de destino; em automação
 * controlada, --confirmar-destino=<host> faz a mesma conferência.
 * O dump descriptografado fica só em memória e vai por stdin ao
 * pg_restore, com conexão por variáveis PG* (sem senha em argv).
 */
import readline from 'node:readline/promises'
import { carregarConfigBackup } from '../src/modulos/backup/config.js'
import { criarArmazenamentoR2 } from '../src/modulos/backup/armazenamento-r2.js'
import { listarManifestos } from '../src/modulos/backup/backup.servico.js'
import { descriptografar, sha256 } from '../src/modulos/backup/criptografia.js'
import { restaurarDump } from '../src/modulos/backup/dump-postgres.js'

const destino = process.env.DATABASE_URL_RESTAURACAO
if (!destino) {
  console.error('Defina DATABASE_URL_RESTAURACAO explicitamente; restauração nunca usa DATABASE_URL por padrão.')
  process.exit(1)
}
let hostDestino
try {
  const url = new URL(destino)
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname) throw new Error()
  hostDestino = url.hostname
} catch {
  console.error('DATABASE_URL_RESTAURACAO inválida.')
  process.exit(1)
}

const idPedido = process.argv.find((arg) => arg.startsWith('--id='))?.split('=')[1]
const destinoConfirmado = process.argv.find((arg) => arg.startsWith('--confirmar-destino='))?.split('=')[1]

try {
  if (destinoConfirmado !== undefined) {
    if (destinoConfirmado !== hostDestino) throw new Error('Host confirmado não bate com o destino.')
  } else {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    const resposta = await rl.question(`Restaurar sobrescreve o banco em ${hostDestino}. Digite o host para confirmar: `)
    rl.close()
    if (resposta.trim() !== hostDestino) throw new Error('Restauração cancelada: host não confirmado.')
  }

  const config = carregarConfigBackup()
  const armazenamento = criarArmazenamentoR2(config)
  const manifestos = await listarManifestos(armazenamento)
  const manifesto = idPedido
    ? manifestos.find((m) => m.id === idPedido && m.status === 'concluido' && m.validado)
    : manifestos.find((m) => m.status === 'concluido' && m.validado)
  const arquivo = manifesto?.arquivos?.[0]
  if (!arquivo?.caminho || !arquivo.sha256 || !arquivo.sha256Original) {
    throw new Error('Nenhum backup válido com manifesto completo foi encontrado.')
  }
  const criptografado = await armazenamento.baixar(arquivo.caminho)
  if (sha256(criptografado) !== arquivo.sha256) throw new Error('Checksum do arquivo criptografado diverge.')
  const dump = descriptografar(criptografado, config.chaves)
  if (sha256(dump) !== arquivo.sha256Original) throw new Error('Checksum do dump descriptografado diverge.')
  await restaurarDump(dump, destino)
  console.log(`Backup ${manifesto.id} restaurado em ${hostDestino}. Rode as migrations e valide os dados.`)
} catch (erro) {
  console.error(`Restauração falhou: ${erro.message}`)
  process.exit(1)
}
