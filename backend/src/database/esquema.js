/**
 * Conferência do esquema necessário para a versão atual da API.
 *
 * O deploy não pode ficar verde no Render se uma migration nova
 * ainda não entrou: listagens quebrariam depois, já com tráfego.
 * A consulta é única e só lê metadados; nenhum dado do negócio é
 * acessado. Erro de conexão é propagado para a subida decidir se
 * aguarda o banco voltar, sem confundir com migration pendente.
 */
import { consultar } from './conexao.js'

const TABELAS_OBRIGATORIAS = [
  'administradores',
  'familias_sessao',
  'sessoes_refresh',
  'barbeiros',
  'fotos_barbeiros',
  'servicos',
  'horarios_funcionamento',
  'bloqueios',
  'clientes',
  'agendamentos',
  'configuracoes',
  'notificacoes',
  'inscricoes_push',
  'avisos_clientes',
  'lembretes_push_agendamento',
]

let esquemaConfirmado = false

export async function verificarEsquemaDeploy() {
  if (esquemaConfirmado) return true
  const { rows } = await consultar(
    `SELECT
       (SELECT count(*)::int FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relkind = 'r'
           AND c.relname = ANY($1::text[]) AND c.relrowsecurity) AS tabelas_rls,
       EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'administradores'
                  AND column_name = 'versao_token') AS versao_token,
       (SELECT count(*)::int FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'sessoes_refresh'
           AND column_name IN ('familia_id', 'persistente', 'ultimo_uso_em',
                               'sucessor_token_cifrado', 'sucessor_expira_em')) AS colunas_sessoes,
       (SELECT count(*)::int FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'agendamentos'
           AND column_name IN ('cancelado_por', 'cancelado_por_nome', 'cancelado_em')) AS colunas_cancelamento,
       EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'notificacoes'
                  AND column_name = 'ocultada_em') AS notificacoes_ocultadas,
       EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'notificacoes'
                  AND column_name = 'lida_em') AS notificacoes_lida_em,
       EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'agendamentos'
                  AND column_name = 'concluido_automaticamente_em') AS conclusao_automatica`,
    [TABELAS_OBRIGATORIAS],
  )
  const linha = rows[0] ?? {}
  const ok =
    linha.tabelas_rls === TABELAS_OBRIGATORIAS.length &&
    linha.versao_token === true &&
    linha.colunas_sessoes === 5 &&
    linha.colunas_cancelamento === 3 &&
    linha.notificacoes_ocultadas === true &&
    linha.notificacoes_lida_em === true &&
    linha.conclusao_automatica === true
  if (ok) esquemaConfirmado = true
  return ok
}
