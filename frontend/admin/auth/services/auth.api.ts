// Chamadas de autenticação da API real (implementação em dashboard/src/lib/api.ts).
// O access token fica só em memória; o refresh é o cookie httpOnly do backend.
export {
  entrar,
  renovarSessao,
  sairDaApi,
  obterAdministradorAtual,
  trocarSenha,
} from '@barber/lib/api'
