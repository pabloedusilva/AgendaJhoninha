import { useEffect, useMemo, useState } from 'react'
import AvisoModal from '@compartilhado/AvisoModal'
import { useNotification } from '../../contexts/NotificationContext'
import {
  atualizarAviso,
  criarAviso,
  listarAvisos,
  mensagemDeErro,
  removerAviso,
  type AvisoApi,
  type DadosAviso,
} from '../../lib/api'

const TITULOS_PRONTOS = [
  'Aviso importante',
  'Horário especial',
  'Feriado',
  'Promoção',
  'Comunicado',
  'Mudança de horário',
  'Fechamento temporário',
  'Novidade',
]

type ModoFormulario = 'um-dia' | 'periodo' | 'dias-especificos'

function hojeLocal(): string {
  const agora = new Date()
  const mes = String(agora.getMonth() + 1).padStart(2, '0')
  const dia = String(agora.getDate()).padStart(2, '0')
  return `${agora.getFullYear()}-${mes}-${dia}`
}

function formatarData(data: string): string {
  const [ano, mes, dia] = data.split('-')
  return `${dia}/${mes}/${ano}`
}

function resumoDatas(aviso: AvisoApi): string {
  if (aviso.modoExibicao === 'dias_especificos') {
    return aviso.datasEspecificas.map(formatarData).join(', ')
  }
  if (!aviso.dataInicio || !aviso.dataFim) return ''
  return aviso.dataInicio === aviso.dataFim
    ? formatarData(aviso.dataInicio)
    : `${formatarData(aviso.dataInicio)} até ${formatarData(aviso.dataFim)}`
}

function situacao(aviso: AvisoApi): { texto: string; classe: string } {
  if (!aviso.ativo) return { texto: 'Inativo', classe: 'bg-surface text-text-dim border-border' }
  const hoje = hojeLocal()
  const vigente =
    aviso.modoExibicao === 'dias_especificos'
      ? aviso.datasEspecificas.includes(hoje)
      : Boolean(aviso.dataInicio && aviso.dataFim && hoje >= aviso.dataInicio && hoje <= aviso.dataFim)
  if (vigente) return { texto: 'Vigente hoje', classe: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' }
  const futuras =
    aviso.modoExibicao === 'dias_especificos'
      ? aviso.datasEspecificas.some((data) => data > hoje)
      : Boolean(aviso.dataInicio && aviso.dataInicio > hoje)
  return futuras
    ? { texto: 'Agendado', classe: 'bg-gold/15 text-gold border-gold/30' }
    : { texto: 'Encerrado', classe: 'bg-surface text-text-dim border-border' }
}

const formularioVazio = (): DadosAviso & { modoFormulario: ModoFormulario } => ({
  titulo: TITULOS_PRONTOS[0],
  descricao: '',
  modoExibicao: 'periodo',
  modoFormulario: 'um-dia',
  dataInicio: hojeLocal(),
  dataFim: hojeLocal(),
  datasEspecificas: [],
  ativo: true,
})

export default function Avisos() {
  const { showSuccess, showError } = useNotification()
  const [avisos, setAvisos] = useState<AvisoApi[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [editandoId, setEditandoId] = useState<string | null>(null)
  const [confirmandoExclusaoId, setConfirmandoExclusaoId] = useState<string | null>(null)
  const [previaAberta, setPreviaAberta] = useState(false)
  const [novaData, setNovaData] = useState(hojeLocal())
  const [formulario, setFormulario] = useState(formularioVazio)

  const carregar = async () => {
    setCarregando(true)
    setErro(null)
    try {
      setAvisos(await listarAvisos())
    } catch (error) {
      setErro(mensagemDeErro(error, 'Não foi possível carregar os avisos.'))
    } finally {
      setCarregando(false)
    }
  }

  useEffect(() => {
    document.title = 'AgendaJhoninha - Dashboard'
    carregar()
  }, [])

  const dadosParaSalvar = useMemo<DadosAviso>(() => {
    if (formulario.modoFormulario === 'dias-especificos') {
      return {
        titulo: formulario.titulo.trim(),
        descricao: formulario.descricao.trim(),
        modoExibicao: 'dias_especificos',
        dataInicio: null,
        dataFim: null,
        datasEspecificas: [...new Set(formulario.datasEspecificas)].sort(),
        ativo: formulario.ativo,
      }
    }
    return {
      titulo: formulario.titulo.trim(),
      descricao: formulario.descricao.trim(),
      modoExibicao: 'periodo',
      dataInicio: formulario.dataInicio,
      dataFim: formulario.modoFormulario === 'um-dia' ? formulario.dataInicio : formulario.dataFim,
      datasEspecificas: [],
      ativo: formulario.ativo,
    }
  }, [formulario])

  const validar = (): string | null => {
    if (dadosParaSalvar.titulo.length < 2) return 'Informe o título do aviso.'
    if (dadosParaSalvar.descricao.length < 2) return 'Informe a descrição do aviso.'
    if (formulario.modoFormulario === 'dias-especificos' && dadosParaSalvar.datasEspecificas.length === 0) {
      return 'Escolha pelo menos um dia para exibir o aviso.'
    }
    if (
      formulario.modoFormulario !== 'dias-especificos' &&
      (!dadosParaSalvar.dataInicio || !dadosParaSalvar.dataFim)
    ) {
      return 'Escolha o dia do aviso.'
    }
    if (
      dadosParaSalvar.dataInicio &&
      dadosParaSalvar.dataFim &&
      dadosParaSalvar.dataFim < dadosParaSalvar.dataInicio
    ) {
      return 'O dia final deve ser igual ou depois do dia inicial.'
    }
    return null
  }

  const limparFormulario = () => {
    setEditandoId(null)
    setFormulario(formularioVazio())
    setNovaData(hojeLocal())
  }

  const salvar = async (evento: React.FormEvent) => {
    evento.preventDefault()
    const problema = validar()
    if (problema) {
      showError('Confira o aviso', problema)
      return
    }
    setSalvando(true)
    try {
      if (editandoId) {
        await atualizarAviso(editandoId, dadosParaSalvar)
        showSuccess('Aviso atualizado!', 'O cliente verá a versão nova na próxima abertura.')
      } else {
        await criarAviso(dadosParaSalvar)
        showSuccess('Aviso criado!', 'Ele aparecerá para o cliente nos dias escolhidos.')
      }
      limparFormulario()
      await carregar()
    } catch (error) {
      showError('Erro ao salvar', mensagemDeErro(error))
    } finally {
      setSalvando(false)
    }
  }

  const editar = (aviso: AvisoApi) => {
    setEditandoId(aviso.id)
    setFormulario({
      titulo: aviso.titulo,
      descricao: aviso.descricao,
      modoExibicao: aviso.modoExibicao,
      modoFormulario:
        aviso.modoExibicao === 'dias_especificos'
          ? 'dias-especificos'
          : aviso.dataInicio === aviso.dataFim
            ? 'um-dia'
            : 'periodo',
      dataInicio: aviso.dataInicio ?? hojeLocal(),
      dataFim: aviso.dataFim ?? hojeLocal(),
      datasEspecificas: aviso.datasEspecificas,
      ativo: aviso.ativo,
    })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const alternarAtivo = async (aviso: AvisoApi) => {
    try {
      await atualizarAviso(aviso.id, {
        titulo: aviso.titulo,
        descricao: aviso.descricao,
        modoExibicao: aviso.modoExibicao,
        dataInicio: aviso.dataInicio,
        dataFim: aviso.dataFim,
        datasEspecificas: aviso.datasEspecificas,
        ativo: !aviso.ativo,
      })
      showSuccess(aviso.ativo ? 'Aviso desativado!' : 'Aviso ativado!')
      await carregar()
    } catch (error) {
      showError('Erro ao atualizar', mensagemDeErro(error))
    }
  }

  const excluir = async (aviso: AvisoApi) => {
    try {
      await removerAviso(aviso.id)
      setConfirmandoExclusaoId(null)
      if (editandoId === aviso.id) limparFormulario()
      showSuccess('Aviso excluído!')
      await carregar()
    } catch (error) {
      showError('Erro ao excluir', mensagemDeErro(error))
    }
  }

  const classeCampo =
    'w-full rounded-xl border border-border bg-surface px-4 py-3 text-text outline-none transition focus:border-gold/60'

  return (
    <div className="grid gap-8">
      <div className="animate-fade-in">
        <h1 className="font-display text-4xl md:text-5xl text-gold mb-2">Avisos</h1>
        <p className="text-text-dim">Mensagem que o cliente vê ao abrir o aplicativo</p>
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(340px,0.8fr)] items-start">
        <form onSubmit={salvar} className="card grid gap-5 animate-fade-in-delayed">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-semibold text-lg">{editandoId ? 'Editar aviso' : 'Novo aviso'}</h2>
            {editandoId && (
              <button type="button" onClick={limparFormulario} className="btn btn-outline">
                Cancelar edição
              </button>
            )}
          </div>

          <div className="grid gap-2">
            <span className="text-sm font-medium text-text-dim">Títulos prontos</span>
            <div className="flex flex-wrap gap-2">
              {TITULOS_PRONTOS.map((titulo) => (
                <button
                  key={titulo}
                  type="button"
                  onClick={() => setFormulario((atual) => ({ ...atual, titulo }))}
                  className={`rounded-full border px-3 py-1.5 text-sm transition ${
                    formulario.titulo === titulo
                      ? 'border-gold bg-gold text-[#1b1408] font-semibold'
                      : 'border-border bg-surface text-text-dim hover:border-gold/50 hover:text-text'
                  }`}
                >
                  {titulo}
                </button>
              ))}
            </div>
          </div>

          <label className="grid gap-2">
            <span className="text-sm font-medium text-text-dim">Título</span>
            <input
              className={classeCampo}
              value={formulario.titulo}
              maxLength={80}
              onChange={(evento) => setFormulario((atual) => ({ ...atual, titulo: evento.target.value }))}
              placeholder="Ex.: Aviso importante"
              required
            />
          </label>

          <label className="grid gap-2">
            <span className="flex items-center justify-between text-sm font-medium text-text-dim">
              Descrição
              <span className="text-xs text-text-dim/70">{formulario.descricao.length}/500</span>
            </span>
            <textarea
              className={`${classeCampo} min-h-28 resize-y`}
              value={formulario.descricao}
              maxLength={500}
              onChange={(evento) => setFormulario((atual) => ({ ...atual, descricao: evento.target.value }))}
              placeholder="Ex.: Neste sábado fecharemos mais cedo, às 16h."
              required
            />
          </label>

          <div className="grid gap-2">
            <span className="text-sm font-medium text-text-dim">Quando exibir</span>
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="Quando exibir o aviso">
              {([
                ['um-dia', 'Um dia'],
                ['periodo', 'Período'],
                ['dias-especificos', 'Dias específicos'],
              ] as const).map(([modo, rotulo]) => (
                <button
                  key={modo}
                  type="button"
                  aria-pressed={formulario.modoFormulario === modo}
                  onClick={() => setFormulario((atual) => ({ ...atual, modoFormulario: modo }))}
                  className={`rounded-xl border px-2 py-2.5 text-sm transition ${
                    formulario.modoFormulario === modo
                      ? 'border-gold bg-gold text-[#1b1408] font-semibold'
                      : 'border-border bg-surface text-text-dim hover:border-gold/50 hover:text-text'
                  }`}
                >
                  {rotulo}
                </button>
              ))}
            </div>
          </div>

          {formulario.modoFormulario === 'um-dia' && (
            <label className="grid gap-2">
              <span className="text-sm font-medium text-text-dim">Dia</span>
              <input
                type="date"
                className={classeCampo}
                value={formulario.dataInicio ?? ''}
                onChange={(evento) =>
                  setFormulario((atual) => ({ ...atual, dataInicio: evento.target.value, dataFim: evento.target.value }))
                }
                required
              />
            </label>
          )}

          {formulario.modoFormulario === 'periodo' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="grid gap-2">
                <span className="text-sm font-medium text-text-dim">Primeiro dia</span>
                <input
                  type="date"
                  className={classeCampo}
                  value={formulario.dataInicio ?? ''}
                  onChange={(evento) => setFormulario((atual) => ({ ...atual, dataInicio: evento.target.value }))}
                  required
                />
              </label>
              <label className="grid gap-2">
                <span className="text-sm font-medium text-text-dim">Último dia</span>
                <input
                  type="date"
                  className={classeCampo}
                  value={formulario.dataFim ?? ''}
                  min={formulario.dataInicio ?? undefined}
                  onChange={(evento) => setFormulario((atual) => ({ ...atual, dataFim: evento.target.value }))}
                  required
                />
              </label>
            </div>
          )}

          {formulario.modoFormulario === 'dias-especificos' && (
            <div className="grid gap-3">
              <div className="flex gap-2">
                <input
                  type="date"
                  aria-label="Dia para adicionar"
                  className={classeCampo}
                  value={novaData}
                  onChange={(evento) => setNovaData(evento.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-outline shrink-0"
                  onClick={() => {
                    if (!novaData) return
                    setFormulario((atual) => ({
                      ...atual,
                      datasEspecificas: [...new Set([...atual.datasEspecificas, novaData])].sort(),
                    }))
                  }}
                >
                  Adicionar
                </button>
              </div>
              {formulario.datasEspecificas.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {formulario.datasEspecificas.map((data) => (
                    <button
                      key={data}
                      type="button"
                      title="Remover este dia"
                      onClick={() =>
                        setFormulario((atual) => ({
                          ...atual,
                          datasEspecificas: atual.datasEspecificas.filter((item) => item !== data),
                        }))
                      }
                      className="rounded-full border border-gold/40 bg-gold/10 px-3 py-1.5 text-sm text-gold transition hover:border-red-500/50 hover:text-red-400"
                    >
                      {formatarData(data)} ×
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-text-dim">Adicione um ou mais dias.</p>
              )}
            </div>
          )}

          <label className="flex items-center justify-between gap-4 rounded-xl border border-border bg-surface px-4 py-3">
            <span>
              <span className="block font-medium">Aviso ativo</span>
              <span className="block text-sm text-text-dim">Desligado, ele não aparece para o cliente.</span>
            </span>
            <input
              type="checkbox"
              className="h-5 w-5 accent-[#c9953b]"
              checked={formulario.ativo}
              onChange={(evento) => setFormulario((atual) => ({ ...atual, ativo: evento.target.checked }))}
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              className="btn btn-outline w-full py-3"
              onClick={() => setPreviaAberta(true)}
            >
              Ver prévia
            </button>
            <button type="submit" className="btn btn-primary w-full py-3" disabled={salvando}>
              {salvando ? 'Salvando…' : editandoId ? 'Salvar alterações' : 'Criar aviso'}
            </button>
          </div>
        </form>

        <section className="grid gap-4 animate-fade-in-delayed" aria-label="Avisos cadastrados">
          <h2 className="font-semibold text-lg">Avisos cadastrados</h2>
          {carregando ? (
            <div className="card text-center py-12">
              <div className="w-10 h-10 border-4 border-gold border-t-transparent rounded-full animate-spin mx-auto mb-4" />
              <p className="text-text-dim">Carregando avisos…</p>
            </div>
          ) : erro ? (
            <div className="card text-center py-10">
              <p className="font-semibold mb-2">Erro ao carregar avisos</p>
              <p className="text-text-dim mb-5">{erro}</p>
              <button type="button" onClick={carregar} className="btn btn-primary">
                Tentar novamente
              </button>
            </div>
          ) : avisos.length === 0 ? (
            <div className="card text-center py-12">
              <p className="text-text-dim">Nenhum aviso cadastrado.</p>
            </div>
          ) : (
            avisos.map((aviso) => {
              const estado = situacao(aviso)
              return (
                <article key={aviso.id} className="card grid gap-3">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-semibold leading-snug">{aviso.titulo}</h3>
                    <span className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-semibold ${estado.classe}`}>
                      {estado.texto}
                    </span>
                  </div>
                  <p className="text-sm text-text-dim leading-relaxed whitespace-pre-line">{aviso.descricao}</p>
                  <p className="text-xs text-text-dim/80">{resumoDatas(aviso)}</p>
                  {confirmandoExclusaoId === aviso.id ? (
                    <div className="grid gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3">
                      <p className="text-sm">Excluir este aviso?</p>
                      <div className="flex gap-2">
                        <button type="button" className="btn btn-danger flex-1" onClick={() => excluir(aviso)}>
                          Excluir
                        </button>
                        <button
                          type="button"
                          className="btn btn-outline flex-1"
                          onClick={() => setConfirmandoExclusaoId(null)}
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="btn btn-outline" onClick={() => editar(aviso)}>
                        Editar
                      </button>
                      <button type="button" className="btn btn-outline" onClick={() => alternarAtivo(aviso)}>
                        {aviso.ativo ? 'Desativar' : 'Ativar'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline text-red-400 hover:border-red-500/50"
                        onClick={() => setConfirmandoExclusaoId(aviso.id)}
                      >
                        Excluir
                      </button>
                    </div>
                  )}
                </article>
              )
            })
          )}
        </section>
      </div>

      {previaAberta && (
        <AvisoModal
          aviso={{
            titulo: formulario.titulo.trim() || 'Aviso importante',
            descricao: formulario.descricao.trim() || 'A descrição do aviso aparecerá aqui.',
          }}
          onFechar={() => setPreviaAberta(false)}
        />
      )}
    </div>
  )
}
