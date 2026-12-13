/**
 * Restaura um backup do R2 em um banco de destino.
 *
 * Uso:
 *   DATABASE_URL_RESTAURACAO=postgres://... npm run restaurar-backup -- [--id=<id>] [--confirmar-producao]
 *
 * Sem --id, usa o backup válido mais recente. Restaurar por cima do
 * banco de produção exige --confirmar-producao explícito.
 */
import { carregarConfigBackup } from '../src/modulos/backup/config.js'
import { criarArmazenamentoR2 } from '../src/modulos/backup/armazenamento-r2.js'
import { listarManifestos } from '../src/modulos/backup/backup.servico.js'
import { descriptografar, sha256 } from '../src/modulos/backup/criptografia.js'
import { restaurarDump } from '../src/modulos/backup/dump-postgres.js'

const argumentos = process.argv.slice(2)
const idPedido = argumentos.find((a) => a.startsWith('--id='))?.slice(5)
const confirmarProducao = argumentos.includes('--confirmar-producao')
const destino = process.env.DATABASE_URL_RESTAURACAO
if (!destino) { console.error('Defina DATABASE_URL_RESTAURACAO com o banco de destino.'); process.exit(1) }

try {
  const config = carregarConfigBackup()
  if (new URL(destino).hostname === new URL(config.DATABASE_URL).hostname && !confirmarProducao) {
    console.error('Destino é o mesmo host de produção. Use --confirmar-producao se for intencional.')
    process.exit(1)
  }
  const armazenamento = criarArmazenamentoR2(config)
  const manifestos = await listarManifestos(armazenamento)
  const manifesto = idPedido
    ? manifestos.find((m) => m.id === idPedido)
    : manifestos.find((m) => m.status === 'concluido' && m.validado)
  if (!manifesto) { console.error('Nenhum backup válido encontrado.'); process.exit(1) }

  const arquivo = manifesto.arquivos[0]
  const criptografado = await armazenamento.baixar(arquivo.caminho)
  if (sha256(criptografado) !== arquivo.sha256) throw new Error('Checksum do arquivo baixado diverge do manifesto')
  const dump = descriptografar(criptografado, config.chaves)
  if (sha256(dump) !== arquivo.sha256Original) throw new Error('Checksum do dump descriptografado diverge do manifesto')
  console.log(`Restaurando backup ${manifesto.id} (${manifesto.criadoEm}) no destino...`)
  await restaurarDump(dump, destino)
  console.log('Restauração concluída. Rode as migrations (npm run migrar) e valide os dados.')
} catch (erro) {
  console.error(`Restauração falhou: ${erro.message}`)
  process.exit(1)
}
