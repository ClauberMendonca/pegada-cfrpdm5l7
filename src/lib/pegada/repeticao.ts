// PEGADA — a repetição de um avanço (rotina).
// A série (recurrence_series) guarda o ritmo; cada vez é um avanço próprio.
// Ao concluir ou pular a vez aberta, o servidor cria a próxima sozinho.
import { useEffect, useState } from 'react'
import pb from '@/lib/pocketbase/client'
import { op } from '@/lib/pegada/api'

export interface RegraDeRepeticao {
  unit: 'day' | 'week' | 'month' | 'year'
  interval: number
  weekdays?: number[]
  selector?: { kind: string; day?: number }
}

/** As escolhas prontas da tela. 'outro' = um ritmo que não é nenhuma delas. */
export type Ritmo = 'nao' | 'dia' | 'dias_uteis' | 'semana' | 'duas_semanas' | 'mes' | 'ano' | 'outro'

export const RITMOS: { valor: Exclude<Ritmo, 'outro'>; nome: string }[] = [
  { valor: 'nao', nome: 'Não repete' },
  { valor: 'dia', nome: 'Todo dia' },
  { valor: 'dias_uteis', nome: 'Dias úteis (segunda a sexta)' },
  { valor: 'semana', nome: 'Toda semana' },
  { valor: 'duas_semanas', nome: 'A cada 2 semanas' },
  { valor: 'mes', nome: 'Todo mês' },
  { valor: 'ano', nome: 'Todo ano' },
]

const DIAS = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo']

/** O ritmo em palavras. Mesma regra do servidor (ritmoEmPalavras). */
export function ritmoEmPalavras(r: RegraDeRepeticao): string {
  const n = r.interval || 1
  if (r.unit === 'day') return n === 1 ? 'todo dia' : `a cada ${n} dias`
  if (r.unit === 'week') {
    const dias = [...(r.weekdays ?? [])].sort()
    if (n === 1 && dias.join(',') === '1,2,3,4,5') return 'nos dias úteis'
    const nomes = dias.map((d) => DIAS[d - 1])
    const quando =
      nomes.length === 0
        ? ''
        : nomes.length === 1
          ? `, ${dias[0] >= 6 ? 'no' : 'na'} ${nomes[0]}`
          : `, em ${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}`
    return (n === 1 ? 'toda semana' : `a cada ${n} semanas`) + quando
  }
  if (r.unit === 'month') {
    const dia = r.selector?.day
    return (n === 1 ? 'todo mês' : `a cada ${n} meses`) + (dia ? `, no dia ${dia}` : '')
  }
  return n === 1 ? 'todo ano' : `a cada ${n} anos`
}

/** Em qual escolha pronta a regra se encaixa. */
export function ritmoDaRegra(r: RegraDeRepeticao | null): Ritmo {
  if (!r) return 'nao'
  const n = r.interval || 1
  if (r.unit === 'day') return n === 1 ? 'dia' : 'outro'
  if (r.unit === 'week') {
    const dias = [...(r.weekdays ?? [])].sort().join(',')
    if (n === 1 && dias === '1,2,3,4,5') return 'dias_uteis'
    if ((r.weekdays ?? []).length !== 1) return 'outro'
    return n === 1 ? 'semana' : n === 2 ? 'duas_semanas' : 'outro'
  }
  if (r.unit === 'month') return n === 1 ? 'mes' : 'outro'
  return n === 1 ? 'ano' : 'outro'
}

/** Liga, troca ou para a repetição de um avanço. */
export async function repetirAvanco(avancoId: string, ritmo: Exclude<Ritmo, 'outro'>): Promise<void> {
  const entrada =
    ritmo === 'duas_semanas'
      ? { frequencia: 'semana', a_cada: 2 }
      : { frequencia: ritmo }
  await op('repetir_avanco', { avanco_id: avancoId, ...entrada })
  limpar()
}

// As séries ativas da pessoa, lidas uma vez e relidas quando algo muda.
let dono: string | null = null
let lendo: Promise<Map<string, RegraDeRepeticao>> | null = null

function limpar() {
  lendo = null
}
if (typeof window !== 'undefined') window.addEventListener('pegada:mudou', limpar)

function seriesAtivas(): Promise<Map<string, RegraDeRepeticao>> {
  const eu = pb.authStore.model?.id ?? null
  if (!lendo || dono !== eu) {
    dono = eu
    lendo = pb
      .collection('recurrence_series')
      .getFullList<{ id: string; rule?: { repeat?: RegraDeRepeticao } }>({
        filter: "status = 'active'",
        fields: 'id,rule',
        requestKey: null,
      })
      .then((lista) => {
        const mapa = new Map<string, RegraDeRepeticao>()
        for (const s of lista) if (s.rule?.repeat) mapa.set(s.id, s.rule.repeat)
        return mapa
      })
      .catch(() => {
        lendo = null
        return new Map<string, RegraDeRepeticao>()
      })
  }
  return lendo
}

/** A regra da repetição de um avanço, ou null quando ele não se repete. */
export function useRepeticao(serieId?: string | null, versao?: unknown): RegraDeRepeticao | null {
  const [regra, setRegra] = useState<RegraDeRepeticao | null>(null)
  const [volta, setVolta] = useState(0)
  useEffect(() => {
    const h = () => setVolta((v) => v + 1)
    window.addEventListener('pegada:mudou', h)
    return () => window.removeEventListener('pegada:mudou', h)
  }, [])
  useEffect(() => {
    if (!serieId) {
      setRegra(null)
      return
    }
    let vivo = true
    void seriesAtivas().then((m) => vivo && setRegra(m.get(serieId) ?? null))
    return () => {
      vivo = false
    }
  }, [serieId, versao, volta])
  return regra
}
