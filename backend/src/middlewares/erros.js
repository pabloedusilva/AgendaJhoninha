/**
 * Tratamento central de erros e de rotas inexistentes.
 * Respostas sempre em JSON no formato { erro: { codigo, mensagem } },
 * sem stack trace, SQL ou detalhes internos.
 */
import { ZodError } from 'zod'
import { ErroAplicacao } from '../utilitarios/erros.js'

export function rotaNaoEncontrada(_requisicao, resposta) {
  resposta.status(404).json({
    erro: { codigo: 'rota_nao_encontrada', mensagem: 'Rota não encontrada.' },
  })
}

// eslint-disable-next-line no-unused-vars
export function tratarErros(erro, _requisicao, resposta, _proximo) {
  if (erro instanceof ErroAplicacao) {
    return resposta.status(erro.status).json({
      erro: { codigo: erro.codigo, mensagem: erro.message },
    })
  }
  if (erro instanceof ZodError) {
    return resposta.status(422).json({
      erro: {
        codigo: 'dados_invalidos',
        mensagem: erro.issues[0]?.message ?? 'Dados inválidos.',
        campos: erro.issues.map((problema) => ({
          campo: problema.path.join('.'),
          mensagem: problema.message,
        })),
      },
    })
  }
  // Violação da constraint anti-duplicidade do banco.
  if (erro?.code === '23P01') {
    return resposta.status(409).json({
      erro: {
        codigo: 'horario_indisponivel',
        mensagem: 'Este horário acabou de ser ocupado. Escolha outro horário.',
      },
    })
  }
  if (erro?.code === '23505') {
    return resposta.status(409).json({
      erro: { codigo: 'conflito', mensagem: 'Registro já existente.' },
    })
  }
  if (erro?.type === 'entity.too.large') {
    return resposta.status(413).json({
      erro: { codigo: 'corpo_muito_grande', mensagem: 'Requisição muito grande.' },
    })
  }
  if (erro instanceof SyntaxError && erro.status === 400) {
    return resposta.status(400).json({
      erro: { codigo: 'json_invalido', mensagem: 'JSON inválido.' },
    })
  }
  console.error('Erro não tratado:', erro?.message)
  return resposta.status(500).json({
    erro: { codigo: 'erro_interno', mensagem: 'Erro interno. Tente novamente.' },
  })
}

/** Envolve handlers assíncronos para encaminhar erros ao tratador central. */
export const assincrono = (funcao) => (requisicao, resposta, proximo) =>
  Promise.resolve(funcao(requisicao, resposta, proximo)).catch(proximo)
