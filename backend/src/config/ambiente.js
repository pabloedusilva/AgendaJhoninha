/**
 * Configuração do ambiente.
 *
 * Todas as variáveis são validadas na subida do servidor: se algo
 * obrigatório estiver faltando ou fraco, a aplicação não inicia.
 * Segredos vivem apenas em variáveis de ambiente, nunca no código.
 */
import { z } from 'zod'

const esquemaAmbiente = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().url('DATABASE_URL inválida'),
  DATABASE_CA_CERT: z.string().optional(),
  // Pool enxuto de propósito: a API roda numa instância só e o Supabase
  // (pooler) tem limite de conexões. Poucas conexões bem reutilizadas
  // atendem melhor do que muitas abertas ao mesmo tempo; requisições
  // além do pool aguardam na fila em vez de derrubar o banco.
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(20).default(5),
  // Teto de duração de qualquer consulta: query travada é cancelada
  // pelo banco e devolve a conexão ao pool em vez de segurá-la.
  DATABASE_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(10_000),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET deve ter pelo menos 32 caracteres'),
  JWT_EXPIRA_EM: z.string().default('15m'),
  REFRESH_TOKEN_DIAS: z.coerce.number().int().min(1).max(30).default(7),
  CORS_ORIGENS: z
    .string()
    .default('http://localhost:5173,http://localhost:5175')
    .transform((valor) =>
      valor
        .split(',')
        .map((origem) => origem.trim().replace(/\/$/, ''))
        .filter(Boolean),
    ),
  FUSO_HORARIO: z.string().default('America/Sao_Paulo'),
})

const resultado = esquemaAmbiente.safeParse(process.env)

if (!resultado.success) {
  const problemas = resultado.error.issues
    .map((problema) => `- ${problema.path.join('.')}: ${problema.message}`)
    .join('\n')
  throw new Error(`Variáveis de ambiente inválidas:\n${problemas}`)
}

export const ambiente = Object.freeze({
  ...resultado.data,
  producao: resultado.data.NODE_ENV === 'production',
})
