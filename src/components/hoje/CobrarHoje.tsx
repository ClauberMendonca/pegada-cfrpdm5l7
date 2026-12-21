// PEGADA — Cobrar hoje: o que está em Esperando e chegou o dia de cobrar.
// Duas saídas por item: chegou (volta a ficar aberto) ou cobrar de novo
// em outro dia. Sem data nova, a espera não sai daqui.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { ActionItem } from '@/types/execution'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { fichaDoAvanco } from '@/lib/pegada/enderecos'
import { cn } from '@/lib/utils'

interface Props {
  itens: ActionItem[]
  /** Hoje, no fuso da pessoa (AAAA-MM-DD). */
  hoje: string
  /** Sugestão para a próxima cobrança (AAAA-MM-DD). */
  proximaSugerida: string
  ocupadoId: string | null
  onChegou: (a: ActionItem) => void
  onAdiar: (a: ActionItem, dia: string) => void
}

const ACAO =
  'flex min-h-11 items-center rounded-full bg-secondary px-4 text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60'

const curto = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`

export function CobrarHoje({ itens, hoje, proximaSugerida, ocupadoId, onChegou, onAdiar }: Props) {
  const [adiando, setAdiando] = useState<{ id: string; dia: string } | null>(null)
  if (itens.length === 0) return null
  return (
    <section aria-label="Cobrar hoje" className="space-y-1" data-cobrar-hoje>
      <div className="px-1 pb-1.5">
        <h2 className="text-[17px] font-semibold text-foreground">Cobrar hoje</h2>
        <p className="text-sm text-muted-foreground">Você estava esperando. Chegou, ou cobra de novo?</p>
      </div>
      <ul className="overflow-hidden rounded-[20px] border border-border bg-card">
        {itens.map((a, i) => {
          const atrasado = Boolean(a.follow_up_on) && (a.follow_up_on as string) < hoje
          return (
            <li key={a.id} className={cn('space-y-2 px-4 py-3', i > 0 && 'border-t border-border')} data-linha-de-cobrar>
              <Link to={fichaDoAvanco(a.id)} className="flex min-w-0 flex-col gap-0.5">
                <span className="break-words text-base font-medium leading-tight text-foreground">{a.title}</span>
                <span className="text-[13px] text-muted-foreground">
                  {a.waiting_for ? `Esperando ${a.waiting_for}` : 'Esperando'}
                  {atrasado && ` · era para cobrar em ${curto(a.follow_up_on as string)}`}
                </span>
              </Link>
              {adiando?.id === a.id ? (
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    onAdiar(a, adiando.dia)
                    setAdiando(null)
                  }}
                >
                  <Input
                    autoFocus
                    type="date"
                    aria-label="Cobrar de novo em"
                    min={hoje}
                    value={adiando.dia}
                    onChange={(e) => setAdiando({ id: a.id, dia: e.target.value })}
                    className="min-h-11 w-auto"
                  />
                  <Button type="submit" className="min-h-11" disabled={ocupadoId !== null || adiando.dia <= hoje}>
                    Guardar
                  </Button>
                  <Button type="button" variant="ghost" className="min-h-11" onClick={() => setAdiando(null)}>
                    Voltar
                  </Button>
                </form>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={ACAO} disabled={ocupadoId !== null} onClick={() => onChegou(a)}>
                    Chegou
                  </button>
                  <button
                    type="button"
                    className={ACAO}
                    disabled={ocupadoId !== null}
                    onClick={() => setAdiando({ id: a.id, dia: proximaSugerida })}
                  >
                    Cobrei, esperar mais
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
