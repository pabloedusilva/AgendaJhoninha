/**
 * Erro de aplicação com status HTTP e código estável.
 * As mensagens são seguras para exibir ao cliente: nunca carregam
 * detalhes internos, SQL ou segredos.
 */
export class ErroAplicacao extends Error {
  constructor(status, codigo, mensagem) {
    super(mensagem)
    this.status = status
    this.codigo = codigo
  }
}

export const naoEncontrado = (recurso = 'Recurso') =>
  new ErroAplicacao(404, 'nao_encontrado', `${recurso} não encontrado.`)

export const requisicaoInvalida = (mensagem) =>
  new ErroAplicacao(400, 'requisicao_invalida', mensagem)

export const conflito = (mensagem) => new ErroAplicacao(409, 'conflito', mensagem)

export const naoAutorizado = (mensagem = 'Credenciais inválidas.') =>
  new ErroAplicacao(401, 'nao_autorizado', mensagem)
