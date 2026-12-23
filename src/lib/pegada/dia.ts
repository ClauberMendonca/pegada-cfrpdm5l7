// PEGADA — o avanço tem uma data só: "quando" (planned_date).
// "Hoje" é o que tem a data de hoje; o principal vale só no dia em que foi
// escolhido; aberto com data passada é o que "ficou de antes".
import pb from '@/lib/pocketbase/client'
import { todayInZone, ownerTimezone } from '@/lib/datetime'
import type { ActionItem } from '@/types/execution'

export function hojeDaPessoa(): string {
  return todayInZone(ownerTimezone((pb.authStore.model as { timezone?: string } | null)?.timezone))
}

const aberto = (a: Pick<ActionItem, 'status'>) => a.status !== 'feita' && a.status !== 'cancelada'

/** Aberto, com data anterior a hoje e fora de Esperando. */
export function ficouDeAntes(a: ActionItem, hoje = hojeDaPessoa()): boolean {
  return aberto(a) && a.status !== 'aguardando' && Boolean(a.planned_date) && (a.planned_date as string) < hoje
}

/**
 * As telas leem "está em Hoje" e "é o principal" destes dois campos. Eles
 * deixaram de ser escolhas guardadas: saem da data do avanço.
 */
export function normalizarAvanco<T extends ActionItem>(a: T, hoje = hojeDaPessoa()): T {
  const deHoje = a.planned_date === hoje
  a.is_today_selected = deHoje
  a.is_next_step = Boolean(a.is_next_step) && deHoje && aberto(a)
  if (!a.kind || a.kind !== 'compromisso') a.kind = 'acao'
  return a
}

/** Para o seletor "Levou quanto?". */
export const TEMPOS_RAPIDOS: { minutos: number; nome: string }[] = [
  { minutos: 15, nome: '15 min' },
  { minutos: 30, nome: '30 min' },
  { minutos: 60, nome: '1 h' },
  { minutos: 120, nome: '2 h ou mais' },
]

export function tempoCurto(minutos: number | undefined | null): string {
  const m = Math.round(Number(minutos) || 0)
  if (m <= 0) return ''
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r ? `${h} h ${r} min` : `${h} h`
}

/** Avisa o app de que um avanço foi concluído, para a barra "O que ficou?". */
export function avisarConclusao(a: Pick<ActionItem, 'id' | 'title'>) {
  window.dispatchEvent(new CustomEvent('pegada:concluiu', { detail: { id: a.id, title: a.title } }))
}

/** Abre a mesma barra para um avanço já feito (botão "O que ficou?"). */
export function pedirOQueFicou(a: Pick<ActionItem, 'id' | 'title' | 'trail' | 'spent_minutes'>) {
  window.dispatchEvent(
    new CustomEvent('pegada:concluiu', {
      detail: { id: a.id, title: a.title, trail: a.trail || '', minutos: a.spent_minutes || 0, fixo: true },
    }),
  )
}
