/**
 * Proteção das rotas de administrador.
 *
 * Exige access token JWT válido (HS256, issuer/audience, claims
 * conferidas) E sessão ainda válida no banco: administrador ativo,
 * versao_token igual à do token e família (sid) não encerrada e
 * dentro do prazo absoluto. É uma consulta por chave primária em
 * cada requisição administrativa — custo pequeno e justificado:
 * logout, troca de senha/usuário e desativação revogam o access
 * token imediatamente, em vez de ele valer até expirar (15 min).
 */
import { consultar } from '../database/conexao.js'
import { verificarAccessToken } from '../modulos/autenticacao/autenticacao.servico.js'
import { ErroAplicacao, naoAutorizado } from '../utilitarios/erros.js'

export async function exigirAdmin(requisicao, _resposta, proximo) {
  const cabecalho = requisicao.get('authorization') ?? ''
  const partes = cabecalho.split(' ')
  if (partes.length !== 2 || partes[0] !== 'Bearer' || !partes[1]) {
    return proximo(naoAutorizado('Faça login para continuar.'))
  }
  let dados
  try {
    dados = verificarAccessToken(partes[1])
  } catch (erro) {
    return proximo(erro)
  }
  try {
    const { rows } = await consultar(
      `SELECT a.id, a.usuario, a.papel
         FROM administradores a
         JOIN familias_sessao f
           ON f.id = $2 AND f.administrador_id = a.id
        WHERE a.id = $1
          AND a.ativo
          AND a.versao_token = $3
          AND f.encerrada_em IS NULL
          AND f.expira_em > now()`,
      [dados.sub, dados.sid, dados.versao_token],
    )
    if (!rows[0]) {
      return proximo(naoAutorizado('Sessão expirada. Faça login novamente.'))
    }
    requisicao.administrador = rows[0]
    requisicao.familiaSessaoId = dados.sid
    return proximo()
  } catch (erro) {
    // Migration de sessões pendente ou banco fora do ar: 503
    // genérico, sem detalhe interno para o cliente.
    console.error('[autenticacao] Falha ao validar a sessão no banco:', erro.message)
    return proximo(
      new ErroAplicacao(
        503,
        'servico_indisponivel',
        'Serviço indisponível no momento. Tente novamente em instantes.',
      ),
    )
  }
}
