/**
 * Ponto de entrada do backend.
 * Sobe o servidor HTTP e encerra com elegância ao receber sinal
 * de desligamento (deploy/restart no Render).
 */
import { networkInterfaces } from 'node:os'
import { criarApp } from './app.js'
import { ambiente } from './config/ambiente.js'
import { pool } from './database/conexao.js'
import { verificarEsquemaDeploy } from './database/esquema.js'
import {
  iniciarProcessadorLembretesPush,
  pararProcessadorLembretesPush,
} from './modulos/notificacoes-push/lembretes.servico.js'
import {
  iniciarConclusaoAutomaticaAgendamentos,
  pararConclusaoAutomaticaAgendamentos,
} from './modulos/agendamentos/conclusao-automatica.servico.js'
import {
  iniciarLimpezaNotificacoesAntigas,
  pararLimpezaNotificacoesAntigas,
} from './modulos/notificacoes/limpeza-notificacoes.servico.js'

// As migrations atuais (sessões, foto, cancelamento e RLS) são obrigatórias:
// sem ela o servidor NÃO sobe, em vez de autenticar no esquema
// antigo. Banco momentaneamente fora do ar é diferente: sobe, a
// tela de carregamento aguarda e a autenticação responde 503
// genérico até o banco voltar.
// Estado do banco para o banner, reaproveitando a conferência do
// esquema feita na subida: nenhuma consulta extra só para exibir.
let bancoConectado = false
try {
  const esquemaOk = await verificarEsquemaDeploy()
  bancoConectado = true
  if (!esquemaOk) {
    console.error(
      '[banco] Migration pendente para esta versão da API. ' +
        'Rode "npm run migrar" no backend antes de subir a API.',
    )
    await pool.end()
    process.exit(1)
  }
} catch (erro) {
  // Sem detalhe interno no log: só o estado, nunca host ou credencial.
  console.warn(
    '[banco] Não foi possível conferir o esquema na subida. ' +
      'A API sobe e a autenticação falha fechada até o banco responder.',
  )
}

// Endereços IPv4 da rede local (Wi-Fi), só para exibição em
// development: permitem abrir a API de outro dispositivo na
// mesma rede. Em produção nada disso é calculado nem exibido.
function enderecosRedeLocal() {
  if (ambiente.NODE_ENV !== 'development') return []
  const enderecos = new Set()
  for (const interfaces of Object.values(networkInterfaces())) {
    for (const rede of interfaces ?? []) {
      if (rede.family === 'IPv4' && !rede.internal) enderecos.add(rede.address)
    }
  }
  return [...enderecos].sort()
}

// Relógios internos de apoio aos crons externos: lembretes push,
// conclusão automática de agendamentos vencidos sem marcação manual
// e limpeza diária de notificações antigas de madrugada.
iniciarProcessadorLembretesPush()
iniciarConclusaoAutomaticaAgendamentos()
iniciarLimpezaNotificacoesAntigas()

const servidor = criarApp().listen(
  ambiente.PORT,
  // Bind explícito: o proxy do Render precisa alcançar o processo
  // na porta injetada. A linha Rede continua só em development.
  '0.0.0.0',
  () => {
    // Exibição de inicialização organizada: só informações públicas
    // vindas do .env, nunca segredo ou string de conexão do banco.
    // Título em maiúsculas e centralizado; conexões alinhadas à
    // esquerda com espaçamento compacto entre rótulo e valor.
    const titulo = `${ambiente.NOME_APLICACAO} - API`
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .toUpperCase()
    const linhas = [
      '',
      `API        ${ambiente.URL_API}`,
      `Cliente    ${ambiente.URL_APP_CLIENTE}`,
      `Dashboard  ${ambiente.URL_DASHBOARD}`,
      ...enderecosRedeLocal().map((endereco) => `Rede       http://${endereco}:${ambiente.PORT}`),
      `Banco      ${bancoConectado ? '● conectado' : '○ desconectado'}`,
      `Ambiente   ${ambiente.NODE_ENV} · porta ${ambiente.PORT}`,
    ].map((linha) => linha.replace(/[\u0000-\u001f\u007f]/g, ' '))
    const largura = Math.max(titulo.length, ...linhas.map((linha) => linha.length)) + 2
    const margemTitulo = Math.max(largura - titulo.length, 0)
    const tituloCentralizado =
      ' '.repeat(Math.floor(margemTitulo / 2)) +
      titulo +
      ' '.repeat(Math.ceil(margemTitulo / 2))
    console.log(
      [
        `╔${'═'.repeat(largura)}╗`,
        `║${tituloCentralizado}║`,
        ...linhas.map((linha) => `║ ${linha.padEnd(largura - 1)}║`),
        `╚${'═'.repeat(largura)}╝`,
      ].join('\n'),
    )
  },
)

async function encerrar(sinal) {
  console.log(`Recebido ${sinal}, encerrando...`)
  pararProcessadorLembretesPush()
  pararConclusaoAutomaticaAgendamentos()
  pararLimpezaNotificacoesAntigas()
  servidor.close(async () => {
    await pool.end()
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 10_000).unref()
}

process.on('SIGTERM', () => encerrar('SIGTERM'))
process.on('SIGINT', () => encerrar('SIGINT'))
