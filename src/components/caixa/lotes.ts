// PEGADA — o que a Caixa faz em lote: manda as operações em pedaços que o
// servidor aceita e avisa com um Desfazer que desfaz tudo de uma vez.
import { toast } from 'sonner'
import { desfazerLote, lote, type LoteItem } from '@/lib/pegada/api'
import { notificarMudanca } from '@/services/actionService'

/** O servidor aceita até 50 operações por lote. */
const POR_LOTE = 50

/** Cada pedaço é tudo ou nada; devolve os lotes gravados, para desfazer. */
export async function emLotes(operacoes: LoteItem[]): Promise<string[]> {
  const ids: string[] = []
  for (let i = 0; i < operacoes.length; i += POR_LOTE) {
    const res = await lote(operacoes.slice(i, i + POR_LOTE))
    ids.push(res.lote_id)
  }
  return ids
}

/** O aviso do que foi feito, com Desfazer para os lotes inteiros. */
export function avisarComDesfazer(feito: string, lotes: string[], onMudou: () => void) {
  toast(feito, {
    duration: 10000,
    action: {
      label: 'Desfazer',
      onClick: () => {
        Promise.all(lotes.map((id) => desfazerLote(id)))
          .then(() => {
            toast.success('Desfeito: voltaram para a Caixa.')
            onMudou()
            notificarMudanca()
          })
          .catch((e: Error) => toast.error(e.message))
      },
    },
  })
}

export const quantasCapturas = (q: number) => (q === 1 ? '1 captura' : `${q} capturas`)
