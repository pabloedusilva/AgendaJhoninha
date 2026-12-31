/**
 * Compatibilidade: o sistema de backup atual é scripts/backup.js.
 * Este arquivo só delega para ele, para nenhum agendamento antigo
 * voltar a gerar o formato legado sem manifesto validado.
 */
import './backup.js'
