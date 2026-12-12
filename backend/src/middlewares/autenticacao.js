/**
 * Proteção das rotas de administrador.
 * Exige access token JWT válido no cabeçalho Authorization: Bearer.
 */
import jwt from 'jsonwebtoken'
import { ambiente } from '../config/ambiente.js'
import { naoAutorizado } from '../utilitarios/erros.js'

export function exigirAdmin(requisicao, _resposta, proximo) {
  const cabecalho = requisicao.get('authorization') ?? ''
  const [tipo, token] = cabecalho.split(' ')
  if (tipo !== 'Bearer' || !token) {
    return proximo(naoAutorizado('Faça login para continuar.'))
  }
  try {
    const dados = jwt.verify(token, ambiente.JWT_SECRET, {
      issuer: 'agenda-jhoninha',
      audience: 'agenda-jhoninha-admin',
    })
    if (dados.papel !== 'admin') return proximo(naoAutorizado('Acesso restrito.'))
    requisicao.administrador = { id: dados.sub, usuario: dados.usuario, papel: dados.papel }
    return proximo()
  } catch {
    return proximo(naoAutorizado('Sessão expirada. Faça login novamente.'))
  }
}
