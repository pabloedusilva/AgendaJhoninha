/**
 * Esquemas de validação de entrada (zod).
 * Tudo que chega do cliente passa por aqui antes de tocar o banco.
 */
import { z } from 'zod'
import { dataValida } from '../utilitarios/datas.js'
import { normalizarImagemServico } from '../modulos/catalogo/imagens-servicos.js'

export const uuid = z.string().uuid('Identificador inválido.')

export const dataLocal = z
  .string()
  .refine(dataValida, 'Data inválida. Use o formato AAAA-MM-DD.')

export const horaLocal = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Hora inválida. Use o formato HH:MM.')

export const telefone = z
  .string()
  .transform((valor) => valor.replace(/\D/g, ''))
  .refine((valor) => valor.length === 10 || valor.length === 11, 'Telefone inválido. Informe DDD + número.')

export const esquemaLogin = z.object({
  usuario: z.string().trim().min(1, 'Informe o usuário.').max(60),
  senha: z.string().min(1, 'Informe a senha.').max(200),
  // "Salvar entrada / manter conectado": sessão persistente em
  // cookie httpOnly. A senha nunca é salva no navegador.
  manterConectado: z.boolean().default(false),
})

export const esquemaTrocarSenha = z.object({
  senhaAtual: z.string().min(1, 'Informe a senha atual.').max(200),
  novaSenha: z
    .string()
    .min(10, 'A nova senha deve ter pelo menos 10 caracteres.')
    // 72 é o limite real do bcrypt: acima disso o restante seria
    // ignorado silenciosamente na comparação.
    .max(72, 'A nova senha deve ter no máximo 72 caracteres.')
    .regex(/[A-Za-z]/, 'A nova senha deve ter pelo menos uma letra.')
    .regex(/\d/, 'A nova senha deve ter pelo menos um número.'),
})

export const esquemaTrocarUsuario = z.object({
  novoUsuario: z
    .string()
    .trim()
    .min(3, 'O nome de usuário deve ter pelo menos 3 caracteres.')
    .max(30, 'O nome de usuário deve ter no máximo 30 caracteres.')
    .regex(
      /^[A-Za-z0-9._-]+$/,
      'Use apenas letras, números, ponto, hífen ou sublinhado no nome de usuário.',
    ),
  senhaAtual: z.string().min(1, 'Informe a senha atual para confirmar.').max(200),
})

export const esquemaNovoAgendamento = z.object({
  barbeiroId: uuid,
  servicoId: uuid,
  data: dataLocal,
  hora: horaLocal,
  clienteNome: z.string().trim().min(2, 'Informe o nome completo.').max(120),
  clienteTelefone: telefone,
  observacoes: z.string().trim().max(500).optional(),
})

export const esquemaCancelarCliente = z.object({ telefone })

export const esquemaBarbeiro = z.object({
  nome: z.string().trim().min(2).max(120),
  especialidade: z.string().trim().max(80).optional(),
  // URL externa é só compatibilidade com cadastro antigo: o fluxo
  // atual envia o arquivo do aparelho. null significa "sem imagem"
  // e limpa foto enviada e URL antiga na mesma atualização.
  fotoUrl: z
    .string()
    .url()
    .max(500)
    .refine((valor) => {
      try {
        const url = new URL(valor)
        return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password
      } catch {
        return false
      }
    }, 'Endereço de foto inválido.')
    .nullable()
    .optional(),
  ordem: z.number().int().min(0).max(999).optional(),
})

export const esquemaAtualizarBarbeiro = esquemaBarbeiro.partial().extend({
  ativo: z.boolean().optional(),
})

export const esquemaServico = z.object({
  nome: z.string().trim().min(2).max(120),
  descricao: z.string().trim().max(500).optional(),
  precoCentavos: z.number().int().min(0).max(1_000_000),
  duracaoMinutos: z.number().int().min(5).max(480),
  // Só imagens da galeria oficial do modal da dashboard: nenhuma
  // URL externa ou arbitrária é aceita nem gravada no banco.
  imagemUrl: z
    .string()
    .transform((valor, contexto) => {
      const canonico = normalizarImagemServico(valor)
      if (!canonico) {
        contexto.addIssue({ code: 'custom', message: 'Escolha uma imagem da galeria de serviços.' })
        return z.NEVER
      }
      return canonico
    })
    .optional(),
  ordem: z.number().int().min(0).max(999).optional(),
})

export const esquemaAtualizarServico = esquemaServico.partial().extend({
  ativo: z.boolean().optional(),
})

export const esquemaFuncionamento = z.object({
  periodos: z
    .array(
      z
        .object({
          diaSemana: z.number().int().min(0).max(6),
          abre: horaLocal,
          fecha: horaLocal,
        })
        .refine((periodo) => periodo.fecha > periodo.abre, 'O fechamento deve ser depois da abertura.'),
    )
    .max(21),
})

// Bloqueio de um dia (formato antigo, com `data`) ou de um período
// contínuo (`dataInicio` até `dataFim`, inclusive). Nos dois casos a
// hora inicial e a final delimitam o intervalo gravado no banco.
// O teto de 366 dias evita um erro de digitação fechar a agenda por
// anos; a confirmação de conflitos só é aceita como booleano explícito.
const diferencaDiasBloqueio = (dataInicio, dataFim) =>
  (Date.parse(`${dataFim}T00:00:00Z`) - Date.parse(`${dataInicio}T00:00:00Z`)) / 86_400_000

export const esquemaBloqueio = z
  .object({
    barbeiroId: uuid.optional(),
    data: dataLocal.optional(),
    dataInicio: dataLocal.optional(),
    dataFim: dataLocal.optional(),
    horaInicio: horaLocal,
    horaFim: horaLocal,
    motivo: z.string().trim().max(200).optional(),
    confirmarConflitos: z.boolean().optional().default(false),
  })
  .strict()
  .superRefine((bloqueio, contexto) => {
    const temDataAntiga = bloqueio.data !== undefined
    const temInicio = bloqueio.dataInicio !== undefined
    const temFim = bloqueio.dataFim !== undefined

    if (temDataAntiga && (temInicio || temFim)) {
      contexto.addIssue({
        code: 'custom',
        path: ['data'],
        message: 'Informe um dia ou um período, não os dois.',
      })
      return
    }
    if (!temDataAntiga && (!temInicio || !temFim)) {
      contexto.addIssue({
        code: 'custom',
        path: ['dataInicio'],
        message: 'Informe o dia do bloqueio ou o primeiro e o último dia do período.',
      })
      return
    }

    const dataInicio = bloqueio.data ?? bloqueio.dataInicio
    const dataFim = bloqueio.data ?? bloqueio.dataFim
    if (dataFim < dataInicio) {
      contexto.addIssue({
        code: 'custom',
        path: ['dataFim'],
        message: 'O último dia do bloqueio deve ser igual ou depois do primeiro dia.',
      })
      return
    }
    if (diferencaDiasBloqueio(dataInicio, dataFim) > 366) {
      contexto.addIssue({
        code: 'custom',
        path: ['dataFim'],
        message: 'O bloqueio pode ter no máximo 366 dias.',
      })
      return
    }
    if (dataInicio === dataFim && bloqueio.horaFim <= bloqueio.horaInicio) {
      contexto.addIssue({
        code: 'custom',
        path: ['horaFim'],
        message: 'O fim do bloqueio deve ser depois do início.',
      })
    }
  })

export const esquemaPerfil = z.object({
  nome: z.string().trim().min(2).max(120).optional(),
  slogan: z.string().trim().max(160).optional(),
  telefone: z.string().trim().max(30).optional(),
  whatsapp: z.string().trim().max(30).optional(),
  instagram: z.string().trim().max(120).optional(),
  instagramAtivo: z.boolean().optional(),
  whatsappAtivo: z.boolean().optional(),
  endereco: z.string().trim().max(250).optional(),
})

export const esquemaStatus = z.object({
  status: z.enum(['confirmado', 'concluido', 'cancelado', 'faltou']),
})

// --- Notificações push --------------------------------------------------
// Endpoint do serviço de push: HTTPS, sem credenciais e somente
// nos serviços conhecidos dos navegadores. Aceitar qualquer host
// transformaria a API em cliente POST arbitrário (SSRF) com VAPID.
const HOSTS_PUSH_PERMITIDOS = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
]
const SUFIXOS_PUSH_PERMITIDOS = ['.notify.windows.com', '.push.microsoft.com']
const endpointPush = z
  .string()
  .max(2048, 'Inscrição de notificação inválida.')
  .refine((valor) => {
    try {
      const url = new URL(valor)
      return url.protocol === 'https:' && !url.username && !url.password && (HOSTS_PUSH_PERMITIDOS.includes(url.hostname) || SUFIXOS_PUSH_PERMITIDOS.some((sufixo) => url.hostname.endsWith(sufixo)))
    } catch {
      return false
    }
  }, 'Inscrição de notificação inválida.')

const chavePush = (minimo, maximo) =>
  z
    .string()
    .min(minimo, 'Inscrição de notificação inválida.')
    .max(maximo, 'Inscrição de notificação inválida.')
    .regex(/^[A-Za-z0-9_-]+$/, 'Inscrição de notificação inválida.')

export const esquemaInscricaoPush = z.object({
  endpoint: endpointPush,
  keys: z.object({
    p256dh: chavePush(80, 120),
    auth: chavePush(16, 40),
  }),
})

export const esquemaRegistrarPushCliente = z.object({
  telefone,
  inscricao: esquemaInscricaoPush,
})

export const esquemaRegistrarPushAdmin = z.object({
  inscricao: esquemaInscricaoPush,
})

export const esquemaRemoverPushCliente = z.object({
  telefone,
  endpoint: endpointPush,
})

export const esquemaRemoverPushAdmin = z.object({
  endpoint: endpointPush,
})

// --- Relatórios administrativos -------------------------------------------
// Período local fechado, com teto de um ano para a agregação nunca
// virar uma varredura sem limite a partir da dashboard.
export const esquemaRelatorio = z
  .object({
    dataInicio: dataLocal,
    dataFim: dataLocal,
  })
  .strict()
  .superRefine((periodo, contexto) => {
    if (periodo.dataFim < periodo.dataInicio) {
      contexto.addIssue({
        code: 'custom',
        message: 'O dia final deve ser igual ou depois do dia inicial.',
      })
      return
    }
    const inicio = Date.parse(`${periodo.dataInicio}T00:00:00Z`)
    const fim = Date.parse(`${periodo.dataFim}T00:00:00Z`)
    const dias = Math.round((fim - inicio) / 86_400_000) + 1
    if (dias > 366) {
      contexto.addIssue({
        code: 'custom',
        message: 'O relatório pode abranger no máximo 366 dias por vez.',
      })
    }
  })

// --- Avisos aos clientes --------------------------------------------------
// Título livre ou pré-moldado da dashboard; o servidor só confere
// tamanho e coerência das datas locais escolhidas.

export const esquemaAviso = z
  .object({
    titulo: z.string().trim().min(2, 'Informe o título do aviso.').max(80),
    descricao: z.string().trim().min(2, 'Informe a descrição do aviso.').max(500),
    modoExibicao: z.enum(['periodo', 'dias_especificos']),
    dataInicio: dataLocal.nullable().optional(),
    dataFim: dataLocal.nullable().optional(),
    datasEspecificas: z.array(dataLocal).max(62).default([]),
    ativo: z.boolean().default(true),
  })
  .superRefine((aviso, contexto) => {
    if (aviso.modoExibicao === 'periodo') {
      if (!aviso.dataInicio || !aviso.dataFim) {
        contexto.addIssue({
          code: 'custom',
          message: 'Escolha o dia inicial e o dia final do aviso.',
        })
      } else if (aviso.dataFim < aviso.dataInicio) {
        contexto.addIssue({
          code: 'custom',
          message: 'O dia final deve ser igual ou depois do dia inicial.',
        })
      }
    }
    if (aviso.modoExibicao === 'dias_especificos' && aviso.datasEspecificas.length === 0) {
      contexto.addIssue({
        code: 'custom',
        message: 'Escolha pelo menos um dia para exibir o aviso.',
      })
    }
  })
