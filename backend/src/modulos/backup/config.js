/**
 * Configuração do sistema de backup.
 *
 * Isolada da configuração da API de propósito: backup roda como
 * processo próprio (GitHub Actions ou manual), nunca dentro do
 * servidor web, e a ausência dessas variáveis não pode impedir a
 * API de subir. Segredos só por variável de ambiente.
 */
import { z } from 'zod'

const esquema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL é obrigatória para o backup'),
  // Cloudflare R2 (API compatível com S3)
  R2_ENDPOINT: z.string().url('R2_ENDPOINT deve ser a URL do endpoint S3 do R2'),
  R2_ACCESS_KEY_ID: z.string().min(1),
  R2_SECRET_ACCESS_KEY: z.string().min(1),
  R2_BUCKET: z.string().min(1).default('agendajhoninha-backups'),
  // Chave de criptografia dos backups: 32 bytes em base64.
  // Gere com: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  // Guarde FORA do R2 e fora do Git (gerenciador de senhas + secret do CI).
  BACKUP_CHAVE_CRIPTOGRAFIA: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'BACKUP_CHAVE_CRIPTOGRAFIA deve ter 32 bytes em base64'),
  // Identificador da chave, para rotação sem perder backups antigos.
  BACKUP_CHAVE_ID: z.string().min(1).default('v1'),
  // Chaves anteriores (somente leitura, para restaurar backups antigos):
  // formato "id1:base64,id2:base64"
  BACKUP_CHAVES_ANTERIORES: z.string().optional(),
  // Retenção (dias/semanas/meses)
  BACKUP_RETENCAO_DIARIOS: z.coerce.number().int().min(1).default(30),
  BACKUP_RETENCAO_SEMANAIS: z.coerce.number().int().min(0).default(8),
  BACKUP_RETENCAO_MENSAIS: z.coerce.number().int().min(0).default(12),
  // Webhook opcional de alerta (POST JSON) em falha/atraso de backup.
  BACKUP_ALERTA_WEBHOOK_URL: z.string().url().optional(),
  BACKUP_TIMEOUT_MS: z.coerce.number().int().min(5_000).default(120_000),
})

export function carregarConfigBackup(env = process.env) {
  const resultado = esquema.safeParse(env)
  if (!resultado.success) {
    const problemas = resultado.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
    throw new Error(`Configuração de backup inválida: ${problemas}`)
  }
  const dados = resultado.data
  const chaves = new Map([[dados.BACKUP_CHAVE_ID, Buffer.from(dados.BACKUP_CHAVE_CRIPTOGRAFIA, 'base64')]])
  if (dados.BACKUP_CHAVES_ANTERIORES) {
    for (const parte of dados.BACKUP_CHAVES_ANTERIORES.split(',')) {
      const [id, base64] = parte.split(':')
      if (id && base64 && Buffer.from(base64, 'base64').length === 32) {
        chaves.set(id.trim(), Buffer.from(base64, 'base64'))
      }
    }
  }
  return { ...dados, chaves }
}
