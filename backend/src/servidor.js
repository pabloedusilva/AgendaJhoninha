/**
 * Ponto de entrada do backend.
 * Sobe o servidor HTTP e encerra com elegância ao receber sinal
 * de desligamento (deploy/restart no Render).
 */
import { networkInterfaces } from 'node:os'
import { criarApp } from './app.js'
import { ambiente } from './config/ambiente.js'
import { pool } from './database/conexao.js'
import { verificarEsquemaAutenticacao } from './modulos/autenticacao/autenticacao.servico.js'

// A migration de segurança de sessões (004/006) é obrigatória:
// sem ela o servidor NÃO sobe, em vez de autenticar no esquema
// antigo. Banco momentaneamente fora do ar é diferente: sobe, a
// tela de carregamento aguarda e a autenticação responde 503
// genérico até o banco voltar.
// Estado do banco para o banner, reaproveitando a conferência do
// esquema feita na subida: nenhuma consulta extra só para exibir.
let bancoConectado = false
try {
  const esquemaOk = await verificarEsquemaAutenticacao()
  bancoConectado = true
  if (!esquemaOk) {
    console.error(
      '[autenticacao] Migration de segurança de sessões pendente (004/006). ' +
        'Rode "npm run migrar" no backend antes de subir a API.',
    )
    await pool.end()
    process.exit(1)
  }
} catch (erro) {
  // Sem detalhe interno no log: só o estado, nunca host ou credencial.
  console.warn(
    '[autenticacao] Não foi possível conferir o esquema de sessões na subida. ' +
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

const servidor = criarApp().listen(
  ambiente.PORT,
  // Escuta na rede local somente em development; em produção
  // vale o padrão da plataforma (Render), sem exposição extra.
  ambiente.NODE_ENV === 'development' ? '0.0.0.0' : undefined,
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
    // Aviso de configuração que quebra a sessão persistente: em
    // produção, CORS_ORIGENS precisa conter as URLs reais do app e
    // do admin; só localhost significa variável não preenchida.
    if (
      ambiente.producao &&
      ambiente.CORS_ORIGENS.every((origem) => origem.includes('localhost'))
    ) {
      console.warn(
        '[config] CORS_ORIGENS só tem localhost em produção: o painel não vai manter a sessão. ' +
          'Preencha com as URLs do app e do admin separadas por vírgula, sem barra no final.',
      )
    }
  },
)

async function encerrar(sinal) {
  console.log(`Recebido ${sinal}, encerrando...`)
  servidor.close(async () => {
    await pool.end()
    process.exit(0)
  })
  setTimeout(() => process.exit(1), 10_000).unref()
}

process.on('SIGTERM', () => encerrar('SIGTERM'))
process.on('SIGINT', () => encerrar('SIGINT'))
