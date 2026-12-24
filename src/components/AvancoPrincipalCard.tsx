import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { op } from '@/lib/pegada/api'
import { usePegadaMudou } from '@/lib/pegada/useMudou'
import { actionService, notificarMudanca } from '@/services/actionService'
import { FioEmNotas, notasDoFio } from '@/components/FioEmNotas'
import { useGlobalFilter } from '@/contexts/FilterContext'

// PEGADA — o Avanço principal do dia, com a frase do fio.
// Fonte: a operação ver_fio_de_hoje (a mesmo que o MCP lê).
// Verde-volt só no botão Concluir: é a ação principal da tela Hoje.

interface AvancoHoje {
  id: string
  titulo: string
  tipo: string
  tipo_nome: string
  contexto: string
  quando?: string
  hora?: string
  fio: {
    frase: string
    sem_fio?: boolean
    resultado?: { id: string; titulo: string } | null
    responsabilidade?: { id: string; titulo: string } | null
    estrategia?: { id: string; titulo: string } | null
    vontade?: { id: string; titulo: string } | null
  }
}
interface FioDeHoje {
  data?: string
  proposito?: string
  principal: AvancoHoje | null
  compromissos: AvancoHoje[]
  para_hoje: AvancoHoje[]
  /** Sem principal: o próximo passo de cada Resultado ativo. */
  candidatos_a_principal?: {
    resultado_id: string
    resultado: string
    prazo: string | null
    avanco: AvancoHoje | null
  }[]
  capturas_pendentes: number
  propostas_pendentes: number
}

// Cartão em superfície com contorno forte; o verde-volt fica só no Concluir e no nó do fio.
const INK = {
  background: 'hsl(var(--card))',
  color: 'hsl(var(--card-foreground))',
  border: '1px solid hsl(var(--input))',
} as const
const ATALHO =
  'flex min-h-[52px] min-w-[150px] flex-1 items-center gap-2.5 rounded-2xl bg-secondary px-3.5 py-2 text-left text-sm leading-tight text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const MUTED = { color: 'hsl(var(--muted-foreground))' } as const

interface Props {
  /** No computador, Hoje tem o painel "O fio de hoje" ao lado: o cartão não repete os degraus de cima. */
  fioAoLado?: boolean
  /** Conteúdo entre o cartão e os atalhos (a lista "Também hoje"). */
  children?: React.ReactNode
  /** Abre a folha de escolha do dia. */
  onEscolher?: () => void
}

export function AvancoPrincipalCard({ children, onEscolher, fioAoLado }: Props) {
  const { contextFilter } = useGlobalFilter()
  const [dados, setDados] = useState<FioDeHoje | null>(null)
  const [ocupado, setOcupado] = useState(false)

  const carregar = useCallback(async () => {
    try {
      const res = await op<FioDeHoje>('ver_fio_de_hoje', {})
      setDados(res.resultado ?? null)
    } catch {
      setDados(null)
    }
  }, [])

  useEffect(() => {
    carregar()
  }, [carregar])
  usePegadaMudou(carregar)

  const executar = async (acao: () => Promise<unknown>) => {
    if (ocupado) return
    setOcupado(true)
    try {
      await acao()
      notificarMudanca()
      await carregar()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível gravar.')
    } finally {
      setOcupado(false)
    }
  }

  if (!dados) return null

  const noContexto = (a: AvancoHoje) => contextFilter === 'todos' || a.contexto === contextFilter
  const principal = dados.principal && noContexto(dados.principal) ? dados.principal : null
  // Primeiro o próximo passo de cada Resultado ativo; depois o que já é de hoje.
  const dosResultados = (dados.candidatos_a_principal ?? []).filter((c) => !c.avanco || noContexto(c.avanco))
  const jaOferecidos = new Set(dosResultados.map((c) => c.avanco?.id).filter(Boolean))
  const candidatos = [...dados.compromissos, ...dados.para_hoje]
    .filter(noContexto)
    .filter((a) => !jaOferecidos.has(a.id))
    .slice(0, 5)

  return (
    <section aria-label="Avanço principal" className="space-y-3">
      {/* Passo 1 da escolha do dia: entra primeiro o que já está marcado. */}
      {dados.compromissos.length > 0 && (
        <div className="rounded-2xl border border-border bg-card px-4 py-3" data-marcados-hoje>
          <p className="text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">
            Já marcado para hoje
          </p>
          <ul className="mt-1">
            {dados.compromissos.map((a) => (
              <li key={a.id}>
                <Link
                  to={`/mapa/avanco/${encodeURIComponent(a.id)}`}
                  className="flex min-h-11 items-center justify-between gap-3 text-base text-foreground"
                >
                  <span className="min-w-0 break-words">{a.titulo}</span>
                  <span className="shrink-0 text-[13px] text-muted-foreground">
                    {a.hora ? `às ${a.hora}` : 'compromisso'}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="rounded-2xl p-5 sm:p-6" style={INK}>
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs uppercase tracking-[0.08em]" style={MUTED}>
            Avanço principal
          </p>
          {principal && (
            <p className="text-[13px]" style={MUTED}>
              {principal.tipo_nome}
            </p>
          )}
        </div>

        {principal ? (
          <>
            {/* O fio em pé: o para quê em cima, a ação embaixo, com o nó verde-volt. */}
            <FioEmNotas
              className="mt-4"
              notas={principal.fio.sem_fio ? [] : notasDoFio(principal.fio)}
              classeDosDegraus={fioAoLado ? 'lg:hidden' : undefined}
              aqui={{ rotulo: principal.fio.sem_fio ? 'Avanço livre' : 'Faço isto', titulo: principal.titulo }}
            />
            <div className="mt-5 flex items-center gap-2">
              <button
                type="button"
                disabled={ocupado}
                onClick={() => executar(() => actionService.updateStatus(principal.id, 'feita'))}
                className="flex h-[52px] flex-1 items-center justify-center gap-2 rounded-md bg-primary px-6 ring-1 ring-inset ring-faisca-tinta text-[17px] font-semibold text-primary-foreground transition-colors duration-200 hover:bg-[var(--pegada-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:opacity-60"
              >
                {ocupado ? (
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                ) : (
                  <Check className="h-5 w-5" aria-hidden="true" />
                )}
                Concluir
              </button>
              <button
                type="button"
                disabled={ocupado}
                aria-label="Trocar o avanço principal"
                onClick={() => executar(() => actionService.unsetNextStep(principal.id))}
                className="flex h-[52px] shrink-0 items-center justify-center rounded-md border border-input px-5 text-base font-medium text-foreground transition-colors duration-200 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
              >
                Trocar
              </button>
            </div>
          </>
        ) : (
          <>
            <h2 className="mt-2 text-2xl font-semibold leading-tight">
              Qual avanço mais aproxima um resultado seu hoje?
            </h2>
            {dosResultados.length > 0 && (
              <div className="mt-4" data-proximo-de-cada-resultado>
                <p className="px-3 text-[13px]" style={MUTED}>
                  O próximo passo de cada resultado
                </p>
                <ul className="mt-1 space-y-1">
                  {dosResultados.map((c) => (
                    <li key={c.resultado_id}>
                      {c.avanco ? (
                        <button
                          type="button"
                          disabled={ocupado}
                          onClick={() => executar(() => actionService.setAsNextStep(c.avanco!.id))}
                          className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 py-1.5 text-left transition-colors duration-200 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span className="flex min-w-0 flex-col">
                            <span className="truncate text-base">{c.avanco.titulo}</span>
                            <span className="truncate text-[13px]" style={MUTED}>
                              {c.resultado}
                            </span>
                          </span>
                          <span className="shrink-0 text-[13px]" style={MUTED}>
                            Escolher
                          </span>
                        </button>
                      ) : (
                        <Link
                          to={`/mapa/resultado/${encodeURIComponent(c.resultado_id)}`}
                          className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 py-1.5 text-left transition-colors duration-200 hover:bg-secondary"
                        >
                          <span className="flex min-w-0 flex-col">
                            <span className="truncate text-base">{c.resultado}</span>
                            <span className="truncate text-[13px]" style={MUTED}>
                              Sem próximo passo. Toque para definir um.
                            </span>
                          </span>
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {candidatos.length > 0 ? (
              <ul className="mt-4 space-y-1">
                {candidatos.map((a) => (
                  <li key={a.id}>
                    <button
                      type="button"
                      disabled={ocupado}
                      onClick={() => executar(() => actionService.setAsNextStep(a.id))}
                      className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 text-left text-base transition-colors duration-200 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="min-w-0 truncate">{a.titulo}</span>
                      <span className="shrink-0 text-[13px]" style={MUTED}>
                        Escolher
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : dosResultados.length > 0 ? null : (
              <p className="mt-3 text-[15px]" style={MUTED}>
                Nada escolhido para hoje ainda.{' '}
                <button
                  type="button"
                  onClick={onEscolher}
                  className="underline underline-offset-4"
                  style={{ color: 'hsl(var(--card-foreground))' }}
                >
                  Escolher agora
                </button>
              </p>
            )}
          </>
        )}
      </div>

      {/* Passo 3 da escolha do dia: completar com poucos outros. */}
      {(() => {
        const abertos = dados.para_hoje.length + (principal ? 1 : 0)
        if (abertos > 5)
          return (
            <p className="rounded-2xl bg-secondary px-4 py-3 text-sm text-foreground" data-dica-do-dia>
              Há {abertos} avanços para hoje. O método sugere de 3 a 5, fora os compromissos: tire o que pode
              esperar.
            </p>
          )
        if (principal && abertos < 3)
          return (
            <p className="px-1 text-sm text-muted-foreground" data-dica-do-dia>
              Complete com poucos outros, até 3 a 5 no dia.{' '}
              <button
                type="button"
                onClick={onEscolher}
                className="font-medium text-foreground underline underline-offset-4"
              >
                Escolher
              </button>
            </p>
          )
        return null
      })()}

      {children}

      {dados.capturas_pendentes + dados.propostas_pendentes > 0 && (
        <Link to="/caixa" className={ATALHO} data-para-decidir>
          <span className="text-xl font-semibold">{dados.capturas_pendentes + dados.propostas_pendentes}</span>
          <span>para decidir na Caixa</span>
        </Link>
      )}
    </section>
  )
}

export default AvancoPrincipalCard
