/**
 * Executa um backup completo agora (banco + imagens referenciadas).
 * Uso: npm run backup   (variáveis em backend/.env ou no ambiente do CI)
 * Sai com código 1 em qualquer falha, para o agendador alertar.
 */
import { carregarConfigBackup } from '../src/modulos/backup/config.js'
import { criarArmazenamentoR2 } from '../src/modulos/backup/armazenamento-r2.js'
import { executarBackup } from '../src/modulos/backup/backup.servico.js'
import { protegerArquivos } from '../src/modulos/backup/arquivos.js'

try {
  const config = carregarConfigBackup()
  const armazenamento = criarArmazenamentoR2(config)
  const manifesto = await executarBackup(config, { armazenamento })
  const arquivos = await protegerArquivos(config, armazenamento)
  console.log(JSON.stringify({ evento: 'arquivos-protegidos', ...arquivos }))
  console.log(`Backup ${manifesto.id} concluído e validado.`)
  if (arquivos.falhas.length) process.exitCode = 1
} catch (erro) {
  console.error(`Backup falhou: ${erro.message}`)
  process.exit(1)
}
