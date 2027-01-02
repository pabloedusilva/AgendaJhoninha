/**
 * Configuração do ambiente.
 *
 * Todas as variáveis são validadas na subida do servidor: se algo
 * obrigatório estiver faltando ou fraco, a aplicação não inicia.
 * Segredos vivem apenas em variáveis de ambiente, nunca no código.
 */
import { z } from 'zod'

// Painéis de hospedagem costumam criar variável opcional vazia.
// Vazio significa ausente; nunca deve derrubar a API nem virar URL.
const opcional = (esquema) =>
  z.preprocess((valor) => (typeof valor === 'string' && valor.trim() === '' ? undefined : valor), esquema.optional())

const esquemaAmbiente = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  // Identidade e endereços públicos dos três serviços, hospedados
  // separadamente (API, app do cliente e dashboard). São essas URLs
  // que conectam os aplicativos: alimentam o banner de inicialização
  // e, sem CORS_ORIGENS explícito, a lista de origens permitidas.
  // São valores públicos (não são segredo), mas mesmo assim vivem no
  // .env/painel do Render, nunca fixos no código.
  NOME_APLICACAO: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .regex(/^[^\u0000-\u001f\u007f]+$/, 'NOME_APLICACAO sem caracteres de controle')
    .default('Agenda Jhoninha'),
  // Sem URL_API, em produção vale a URL que o próprio Render injeta
  // (RENDER_EXTERNAL_URL); no desenvolvimento, localhost na porta.
  URL_API: opcional(z.string()),
  RENDER_EXTERNAL_URL: opcional(z.string()),
  URL_APP_CLIENTE: z.string().default('http://localhost:5173'),
  URL_DASHBOARD: z.string().default('http://localhost:5175'),
  DATABASE_URL: z.string().url('DATABASE_URL inválida'),
  DATABASE_CA_CERT: opcional(z.string()),
  // Pool enxuto de propósito: a API roda numa instância só e o Supabase
  // (pooler) tem limite de conexões. Poucas conexões bem reutilizadas
  // atendem melhor do que muitas abertas ao mesmo tempo; requisições
  // além do pool aguardam na fila em vez de derrubar o banco.
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(20).default(5),
  // Teto de duração de qualquer consulta: query travada é cancelada
  // pelo banco e devolve a conexão ao pool em vez de segurá-la.
  DATABASE_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(60_000).default(10_000),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET deve ter pelo menos 32 caracteres').refine((valor) => !/troque|exemplo|placeholder/i.test(valor) && new Set(valor).size >= 12, 'JWT_SECRET parece placeholder ou fraco demais'),
  // Access token curto por desenho: no máximo 15 minutos, mesmo se
  // a variável for preenchida errada no painel.
  JWT_EXPIRA_EM: z
    .string()
    .default('15m')
    .refine((valor) => {
      const casamento = /^(\d+)(s|m)$/.exec(valor)
      if (!casamento) return false
      const segundos = Number(casamento[1]) * (casamento[2] === 'm' ? 60 : 1)
      return segundos >= 60 && segundos <= 15 * 60
    }, 'JWT_EXPIRA_EM deve ser de 60s a 15m (ex.: 15m)'),
  // Prazo absoluto da sessão com "manter conectado" (cookie
  // persistente). A rotação do refresh não estende esse prazo.
  REFRESH_TOKEN_DIAS: z.coerce.number().int().min(1).max(30).default(30),
  // Prazo da sessão sem "manter conectado" (cookie de sessão do
  // navegador; no servidor, expira neste teto de horas).
  SESSAO_CURTA_HORAS: z.coerce.number().int().min(1).max(12).default(12),
  // Opcional: sem CORS_ORIGENS, as origens permitidas são derivadas
  // de URL_APP_CLIENTE e URL_DASHBOARD, para a conexão entre os
  // serviços ter uma fonte única no .env. Preenchido, ele prevalece.
  CORS_ORIGENS: opcional(z.string())
    .transform((valor) =>
      valor === undefined
        ? undefined
        : valor
            .split(',')
            .map((origem) => origem.trim().replace(/\/$/, ''))
            .filter(Boolean),
    ),
  // Proxy reverso (Render): só confiar em X-Forwarded-For/Proto
  // quando há proxy de verdade. NODE_ENV=production sozinho não
  // prova isso; no Render é automático e TRUST_PROXY força o valor.
  TRUST_PROXY: opcional(z.enum(['true', 'false'])),
  RENDER: opcional(z.string()),
  FUSO_HORARIO: z.string().default('America/Sao_Paulo').refine((valor) => { try { new Intl.DateTimeFormat('pt-BR', { timeZone: valor }); return true } catch { return false } }, 'FUSO_HORARIO inválido'),
  // Notificações push (Web Push/VAPID). Opcionais: sem as três, a API
  // sobe normalmente e apenas não envia push. A chave privada é segredo
  // do servidor e nunca é exposta ao navegador; só a pública é.
  VAPID_PUBLIC_KEY: opcional(z.string().regex(/^[A-Za-z0-9_-]{80,120}$/, 'VAPID_PUBLIC_KEY inválida (base64url)')),
  VAPID_PRIVATE_KEY: opcional(z.string().regex(/^[A-Za-z0-9_-]{40,60}$/, 'VAPID_PRIVATE_KEY inválida (base64url)')),
  VAPID_SUBJECT: opcional(z.string().refine((valor) => valor.startsWith('mailto:') || valor.startsWith('https://'), 'VAPID_SUBJECT deve começar com mailto: ou https://')),
  // Segredo do cron externo que acorda a API a cada minuto para
  // processar lembretes push. Opcional: sem ele, o endpoint interno
  // fica desligado e só o relógio interno processa enquanto a API
  // estiver acordada. Nunca vai para o navegador nem para o Git.
  SEGREDO_CRON_LEMBRETES_PUSH: opcional(
    z.string().min(32).max(200).regex(/^\S+$/, 'SEGREDO_CRON_LEMBRETES_PUSH sem espaços'),
  ),
  // Segredo próprio do cron que conclui agendamentos vencidos sem
  // marcação manual. Separado do segredo dos lembretes para cada
  // tarefa poder ser revogada sem derrubar a outra. Sem ele, só o
  // relógio interno processa enquanto a API estiver acordada.
  SEGREDO_CRON_CONCLUSAO_AUTOMATICA: opcional(
    z.string().min(32).max(200).regex(/^\S+$/, 'SEGREDO_CRON_CONCLUSAO_AUTOMATICA sem espaços'),
  ),
  // Segredo próprio do cron diário de madrugada que limpa
  // notificações antigas. Separado dos demais para poder ser
  // revogado sem derrubar lembretes ou conclusão automática. Sem
  // ele, o endpoint fica desligado e só o relógio interno tenta
  // limpar se a API estiver acordada no horário.
  SEGREDO_CRON_LIMPEZA_NOTIFICACOES: opcional(
    z.string().min(32).max(200).regex(/^\S+$/, 'SEGREDO_CRON_LIMPEZA_NOTIFICACOES sem espaços'),
  ),
}).superRefine((dados, contexto) => {
  // Cada URL pública e cada origem precisa ser exatamente
  // esquema://host[:porta], sem caminho, consulta ou credenciais:
  // é essa lista que decide CORS e a defesa CSRF das rotas de
  // cookie, e as URLs alimentam o banner de inicialização.
  const validarUrlPublica = (campo, valor) => {
    const origem = valor.replace(/\/$/, '')
    let url
    try {
      url = new URL(origem)
    } catch {
      url = null
    }
    const formatoValido =
      url &&
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.origin === origem &&
      !url.username &&
      !url.password
    if (!formatoValido) {
      contexto.addIssue({
        code: z.ZodIssueCode.custom,
        path: [campo],
        message: `URL inválida em ${campo}: ${valor} (use https://dominio, sem caminho)`,
      })
      return
    }
    const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname)
    if (dados.NODE_ENV === 'production' && (url.protocol !== 'https:' || local)) {
      contexto.addIssue({
        code: z.ZodIssueCode.custom,
        path: [campo],
        message: `URL de produção deve ser HTTPS pública em ${campo}: ${valor}`,
      })
    }
  }
  for (const campo of ['URL_API', 'RENDER_EXTERNAL_URL', 'URL_APP_CLIENTE', 'URL_DASHBOARD']) {
    if (dados[campo]) validarUrlPublica(campo, dados[campo])
  }
  for (const origem of dados.CORS_ORIGENS ?? []) {
    validarUrlPublica('CORS_ORIGENS', origem)
  }
  if (dados.RENDER === 'true' && dados.NODE_ENV !== 'production') {
    contexto.addIssue({ code: z.ZodIssueCode.custom, path: ['NODE_ENV'], message: 'No Render, NODE_ENV deve ser production.' })
  }
  try {
    const banco = new URL(dados.DATABASE_URL)
    const sslmode = banco.searchParams.get('sslmode')
    if (!['postgres:', 'postgresql:'].includes(banco.protocol) || !banco.hostname || !banco.username || !banco.password || banco.pathname.length < 2 || sslmode === 'disable') {
      contexto.addIssue({ code: z.ZodIssueCode.custom, path: ['DATABASE_URL'], message: 'DATABASE_URL deve ser PostgreSQL completa, com TLS não desativado.' })
    }
  } catch {
    contexto.addIssue({ code: z.ZodIssueCode.custom, path: ['DATABASE_URL'], message: 'DATABASE_URL inválida.' })
  }
  const informadas = [dados.VAPID_PUBLIC_KEY, dados.VAPID_PRIVATE_KEY, dados.VAPID_SUBJECT].filter(
    Boolean,
  ).length
  if (informadas > 0 && informadas < 3) {
    contexto.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['VAPID_PUBLIC_KEY'],
      message:
        'Configure VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY e VAPID_SUBJECT juntas, ou nenhuma delas.',
    })
  }
})

const resultado = esquemaAmbiente.safeParse(process.env)

if (!resultado.success) {
  const problemas = resultado.error.issues
    .map((problema) => `- ${problema.path.join('.')}: ${problema.message}`)
    .join('\n')
  throw new Error(`Variáveis de ambiente inválidas:\n${problemas}`)
}

const semBarraFinal = (valor) => valor.replace(/\/$/, '')

export const ambiente = Object.freeze({
  ...resultado.data,
  // URL pública da API: a do .env prevalece; sem ela, a que o
  // Render injeta; no desenvolvimento, localhost na porta local.
  URL_API: semBarraFinal(
    resultado.data.URL_API ??
      resultado.data.RENDER_EXTERNAL_URL ??
      `http://localhost:${resultado.data.PORT}`,
  ),
  URL_APP_CLIENTE: semBarraFinal(resultado.data.URL_APP_CLIENTE),
  URL_DASHBOARD: semBarraFinal(resultado.data.URL_DASHBOARD),
  // Origens permitidas: CORS_ORIGENS explícito prevalece; sem ele,
  // derivam das URLs dos dois frontends (fonte única no .env).
  CORS_ORIGENS:
    resultado.data.CORS_ORIGENS?.length > 0
      ? resultado.data.CORS_ORIGENS
      : [
          semBarraFinal(resultado.data.URL_APP_CLIENTE),
          semBarraFinal(resultado.data.URL_DASHBOARD),
        ],
  producao: resultado.data.NODE_ENV === 'production',
  // Um único proxy confiável (Render). Fora dele, cabeçalhos
  // X-Forwarded-* de qualquer cliente são ignorados, para não
  // forjar IP (rate limit) nem HTTPS (cookie) em desenvolvimento.
  confiarProxy:
    resultado.data.TRUST_PROXY !== undefined
      ? resultado.data.TRUST_PROXY === 'true'
      : resultado.data.RENDER === 'true',
})
