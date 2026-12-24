// PEGADA — os toques rápidos de um avanço, fora do Hoje: Amanhã, Esperando,
// Depois e Repetir. Os mesmos da linha do Hoje, agora na linha do avanço das
// fichas e do Mapa. Um toque cada: o avanço muda de lugar e a linha fecha.
import { useState, type ReactNode } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { actionService, notificarMudanca } from '@/services/actionService'
import { hojeDaPessoa } from '@/lib/pegada/dia'
import { repetirAvanco } from '@/lib/pegada/repeticao'
import { cn } from '@/lib/utils'

/** O mínimo que os toques precisam saber do avanço, venha ele da ficha ou do Mapa. */
export interface AvancoDosToques {
  id: string
  titulo: string
  /** A data do avanço (AAAA-MM-DD); vazio = guardado para Depois. */
  quando?: string
  /** Já se repete: os toques de Repetir somem. */
  repete?: boolean
  /** Em Esperando: o único toque é "Chegou", que devolve o avanço a aberto. */
  esperando?: boolean
}

function emDias(dia: string, n: number): string {
  const d = new Date(`${dia}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
// Sem a pessoa escolher, a cobrança de uma espera fica para daqui a 3 dias.
const DIAS_ATE_COBRAR = 3

const TOQUE =
  'flex min-h-11 items-center rounded-md bg-secondary px-4 text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60'

interface Props {
  avanco: AvancoDosToques
  /** Sem toques: avanço feito, cancelado ou com outra pessoa. */
  semToques?: boolean
  /** A linha do avanço; o botão dos toques entra no fim dela. */
  children: ReactNode
  className?: string
}

export function ToquesDoAvanco({ avanco, semToques, children, className }: Props) {
  const [aberto, setAberto] = useState(false)
  const [espera, setEspera] = useState<{ quem: string; cobrar: string } | null>(null)
  const [gravando, setGravando] = useState(false)

  const hoje = hojeDaPessoa()
  const amanha = emDias(hoje, 1)
  const quando = (avanco.quando || '').slice(0, 10)

  const fechar = () => {
    setAberto(false)
    setEspera(null)
  }

  const gravar = async (acao: () => Promise<unknown>, feito: string, falha: string) => {
    if (gravando) return
    setGravando(true)
    try {
      await acao()
      fechar()
      toast(feito)
      notificarMudanca()
    } catch (err: unknown) {
      toast.error(falha, {
        description: err instanceof Error && err.message ? err.message : 'Verifique a conexão e tente de novo.',
      })
    } finally {
      setGravando(false)
    }
  }

  if (semToques) return <div className={cn('flex items-center gap-1', className)}>{children}</div>

  return (
    <div className={className}>
      <div className="flex items-center gap-1">
        {children}
        <button
          type="button"
          aria-expanded={aberto}
          aria-label={`Toques rápidos: ${avanco.titulo}`}
          title={avanco.esperando ? 'Chegou o que você esperava?' : 'Amanhã, Esperando, Depois ou Repetir'}
          onClick={() => (aberto ? fechar() : setAberto(true))}
          className={cn(
            'flex h-11 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            aberto && 'bg-secondary text-foreground',
          )}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {aberto && (
        <div className="pb-2 pl-8 pr-1 pt-1" data-toques-do-avanco>
          {avanco.esperando ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={TOQUE}
                disabled={gravando}
                onClick={() =>
                  void gravar(
                    () => actionService.updateStatus(avanco.id, 'pronta'),
                    'Voltou a ficar aberto',
                    'Não foi possível gravar',
                  )
                }
              >
                Chegou
              </button>
            </div>
          ) : espera ? (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                void gravar(
                  () => actionService.updateStatus(avanco.id, 'aguardando', espera.quem.trim(), espera.cobrar),
                  'Ficou em Esperando',
                  'Não foi possível marcar a espera',
                )
              }}
            >
              <Input
                autoFocus
                aria-label="De quem ou do quê você está esperando?"
                placeholder="De quem ou do quê?"
                value={espera.quem}
                onChange={(e) => setEspera({ ...espera, quem: e.target.value })}
                className="min-h-11 w-full sm:w-auto sm:min-w-0 sm:flex-1"
              />
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                Cobrar em
                <Input
                  type="date"
                  aria-label="Cobrar em"
                  min={hoje}
                  value={espera.cobrar}
                  onChange={(e) => setEspera({ ...espera, cobrar: e.target.value })}
                  className="min-h-11 w-auto"
                />
              </label>
              <Button type="submit" className="min-h-11" disabled={gravando || !espera.quem.trim()}>
                Marcar espera
              </Button>
            </form>
          ) : (
            <div className="flex flex-wrap gap-2">
              {quando !== amanha && (
                <button
                  type="button"
                  className={TOQUE}
                  disabled={gravando}
                  onClick={() =>
                    void gravar(
                      () => actionService.update(avanco.id, { planned_date: amanha }),
                      'Ficou para amanhã',
                      'Não foi possível deixar para amanhã',
                    )
                  }
                >
                  Amanhã
                </button>
              )}
              <button
                type="button"
                className={TOQUE}
                disabled={gravando}
                onClick={() => setEspera({ quem: '', cobrar: emDias(hoje, DIAS_ATE_COBRAR) })}
              >
                Esperando
              </button>
              {/* Depois = sem data. Quem já está sem data não precisa do toque. */}
              {quando && (
                <button
                  type="button"
                  className={TOQUE}
                  disabled={gravando}
                  onClick={() =>
                    void gravar(
                      () => actionService.update(avanco.id, { planned_date: '' }),
                      'Guardado para depois',
                      'Não foi possível guardar para depois',
                    )
                  }
                >
                  Depois
                </button>
              )}
              {!avanco.repete &&
                (
                  [
                    ['Repetir todo dia', 'dia', 'Agora se repete todo dia'],
                    ['Repetir toda semana', 'semana', 'Agora se repete toda semana'],
                  ] as const
                ).map(([nome, ritmo, feito]) => (
                  <button
                    key={ritmo}
                    type="button"
                    className={TOQUE}
                    disabled={gravando}
                    onClick={() => void gravar(() => repetirAvanco(avanco.id, ritmo), feito, 'Não foi possível repetir')}
                  >
                    {nome}
                  </button>
                ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export default ToquesDoAvanco
