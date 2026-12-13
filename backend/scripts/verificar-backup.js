/**
 * Verifica se existe backup válido recente; alerta e sai com
 * código 1 se estiver ausente ou atrasado. Uso: npm run verificar-backup
 */
import { carregarConfigBackup } from '../src/modulos/backup/config.js'
import { criarArmazenamentoR2 } from '../src/modulos/backup/armazenamento-r2.js'
import { verificarUltimoBackup } from '../src/modulos/backup/backup.servico.js'

try {
  const config = carregarConfigBackup()
  const resultado = await verificarUltimoBackup(config, criarArmazenamentoR2(config))
  if (!resultado.ok) { console.error(`Backup atrasado/ausente: ${resultado.motivo ?? `${Math.round(resultado.idadeHoras)}h`}`); process.exit(1) }
  console.log(`Último backup válido: ${resultado.ultimo.id} há ${resultado.idadeHoras.toFixed(1)}h.`)
} catch (erro) {
  console.error(`Verificação falhou: ${erro.message}`)
  process.exit(1)
}
