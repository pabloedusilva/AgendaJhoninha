/**
 * Política de retenção dos backups (avô-pai-filho):
 * diários por N dias, um por semana por N semanas, um por mês
 * por N meses. Função pura e testável: recebe os manifestos e
 * devolve o que manter e o que apagar.
 *
 * Proteções: o backup válido mais recente NUNCA é apagado, e só
 * entram na limpeza manifestos concluídos e validados.
 */

function chaveDia(data) { return data.toISOString().slice(0, 10) }
function chaveSemana(data) {
  const d = new Date(Date.UTC(data.getUTCFullYear(), data.getUTCMonth(), data.getUTCDate()))
  const dia = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - dia)
  const inicioAno = new Date(Date.UTC(d.getUTCFullYear(), 0, 1))
  const semana = Math.ceil(((d - inicioAno) / 86_400_000 + 1) / 7)
  return `${d.getUTCFullYear()}-S${String(semana).padStart(2, '0')}`
}
function chaveMes(data) { return data.toISOString().slice(0, 7) }

export function aplicarRetencao(manifestos, { diarios = 30, semanais = 8, mensais = 12, agora = new Date() } = {}) {
  const validos = manifestos
    .filter((m) => m.status === 'concluido' && m.validado)
    .sort((a, b) => new Date(b.criadoEm) - new Date(a.criadoEm))
  const manter = new Set()
  if (validos.length) manter.add(validos[0].id) // mais recente: intocável

  const limiteDiario = new Date(agora.getTime() - diarios * 86_400_000)
  const semanasVistas = new Set()
  const mesesVistos = new Set()
  const limiteSemanal = new Date(agora.getTime() - semanais * 7 * 86_400_000)
  const limiteMensal = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth() - mensais, agora.getUTCDate()))

  for (const m of validos) {
    const data = new Date(m.criadoEm)
    if (data >= limiteDiario) manter.add(m.id)
    const semana = chaveSemana(data)
    if (data >= limiteSemanal && !semanasVistas.has(semana)) { semanasVistas.add(semana); manter.add(m.id) }
    const mes = chaveMes(data)
    if (data >= limiteMensal && !mesesVistos.has(mes)) { mesesVistos.add(mes); manter.add(m.id) }
    void chaveDia
  }
  return {
    manter: validos.filter((m) => manter.has(m.id)),
    apagar: validos.filter((m) => !manter.has(m.id)),
  }
}
