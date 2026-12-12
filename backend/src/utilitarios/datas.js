/**
 * Utilitários de data e hora.
 *
 * Regra do sistema: o banco guarda instantes em UTC (timestamptz) e
 * toda a operação da barbearia acontece no fuso America/Sao_Paulo.
 * A conversão entre "data + hora local" e o instante UTC é feita aqui,
 * num único lugar, para não existirem horários deslocados ou sumidos.
 */
import { ambiente } from '../config/ambiente.js'

const FUSO = ambiente.FUSO_HORARIO

const formatadorPartes = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

/** Deslocamento do fuso em relação ao UTC, em milissegundos, num instante. */
function deslocamentoFuso(instante) {
  const partes = Object.fromEntries(
    formatadorPartes.formatToParts(instante).map((parte) => [parte.type, parte.value]),
  )
  const comoUtc = Date.UTC(
    Number(partes.year),
    Number(partes.month) - 1,
    Number(partes.day),
    Number(partes.hour),
    Number(partes.minute),
    Number(partes.second),
  )
  return comoUtc - instante.getTime()
}

/**
 * Converte uma data local (AAAA-MM-DD) e hora local (HH:MM) da barbearia
 * para o instante UTC correspondente.
 */
export function localParaUtc(data, hora) {
  const [ano, mes, dia] = data.split('-').map(Number)
  const [horas, minutos] = hora.split(':').map(Number)
  const chuteUtc = Date.UTC(ano, mes - 1, dia, horas, minutos)
  // Duas passagens resolvem também viradas de horário de verão.
  let instante = chuteUtc - deslocamentoFuso(new Date(chuteUtc))
  instante = chuteUtc - deslocamentoFuso(new Date(instante))
  return new Date(instante)
}

/** Data local (AAAA-MM-DD) de um instante, no fuso da barbearia. */
export function dataLocalDe(instante) {
  const partes = Object.fromEntries(
    formatadorPartes.formatToParts(instante).map((parte) => [parte.type, parte.value]),
  )
  return `${partes.year}-${partes.month}-${partes.day}`
}

/** Hora local (HH:MM) de um instante, no fuso da barbearia. */
export function horaLocalDe(instante) {
  const partes = Object.fromEntries(
    formatadorPartes.formatToParts(instante).map((parte) => [parte.type, parte.value]),
  )
  return `${partes.hour}:${partes.minute}`
}

/** Dia da semana local (0 = domingo ... 6 = sábado) de uma data AAAA-MM-DD. */
export function diaDaSemanaLocal(data) {
  const meioDiaUtc = localParaUtc(data, '12:00')
  const nome = new Intl.DateTimeFormat('en-US', { timeZone: FUSO, weekday: 'short' }).format(meioDiaUtc)
  return { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[nome]
}

/** Soma minutos a uma hora HH:MM e devolve HH:MM (sem virar o dia). */
export function somarMinutosHora(hora, minutos) {
  const [horas, mins] = hora.split(':').map(Number)
  const total = horas * 60 + mins + minutos
  const h = Math.floor(total / 60)
  const m = total % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/** Minutos desde a meia-noite de uma hora HH:MM ou HH:MM:SS. */
export function minutosDaHora(hora) {
  const [horas, minutos] = hora.split(':').map(Number)
  return horas * 60 + minutos
}

/** Valida se o texto é uma data real no formato AAAA-MM-DD. */
export function dataValida(data) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return false
  const [ano, mes, dia] = data.split('-').map(Number)
  const conferencia = new Date(Date.UTC(ano, mes - 1, dia))
  return (
    conferencia.getUTCFullYear() === ano &&
    conferencia.getUTCMonth() === mes - 1 &&
    conferencia.getUTCDate() === dia
  )
}
