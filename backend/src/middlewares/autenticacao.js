/**
 * Proteção das rotas de administrador.
 *
 * Exige access token JWT válido (HS256, issuer/audience, claims
 * conferidas) E sessão ainda válida no banco: administrador ativo,
 * versao_token igual à do token e família (sid) não encerrada e
 * dentro do prazo absoluto. A conferência no banco tem cache de
 * poucos segundos com coalescência (ver autenticacao.servico.js),
 * para a rajada de requisições da dashboard não disputar o pool de
 * conexões do Supabase; logout e troca de credenciais invalidam o
 * cache na hora, então a revogação continua imediata em vez de o
 * token valer até expirar (15 min).
 */
import {
  validarSessaoAccessToken,
  verificarAccessToken,
} from '../modulos/autenticacao/autenticacao.servico.js'
import { ErroAplicacao, naoAutorizado } from '../utilitarios/erros.js'

export async function exigirAdmin(requisicao, resposta, proximo) {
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
    const administrador = await validarSessaoAccessToken(dados)
    if (!administrador) {
      return proximo(naoAutorizado('Sessão expirada. Faça login novamente.'))
    }
    requisicao.administrador = administrador
    requisicao.familiaSessaoId = dados.sid
    return proximo()
  } catch (erro) {
    // Migration de sessões pendente ou banco fora do ar/saturado:
    // 503 genérico com Retry-After, sem detalhe interno para o
    // cliente e sem derrubar a sessão (o painel tenta de novo).
    console.error('[autenticacao] Falha ao validar a sessão no banco:', erro.message)
    resposta.set('Retry-After', '2')
    return proximo(
      new ErroAplicacao(
        503,
        'servico_indisponivel',
        'Serviço indisponível no momento. Tente novamente em instantes.',
      ),
    )
  }
}
