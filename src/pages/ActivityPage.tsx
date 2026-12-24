import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ChevronRight } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import pb from '@/lib/pocketbase/client'
import { Button } from '@/components/ui/button'
import { Losango, Ponto } from '@/components/MarcaDeQuem'
import {
  desfazer,
  desfazerLote,
  op,
  type EventoHistorico,
  type LinhaHistorico,
} from '@/lib/pegada/api'
import { cn } from '@/lib/utils'

// PEGADA — Histórico: o que cada um fez (pessoa, agentes), em linhas. O que
// foi feito de uma vez (um lote, ou o mesmo gesto repetido em seguida) ocupa
// uma linha só, que abre; cada linha diz quem fez e por quê, e quase tudo se
// desfaz. As propostas que esperam decisão ficam na Caixa, e o acesso de cada
// agente em Agentes de IA (/agentes).

interface AgentRow {
  id: string
  name: string
}

interface Pagina {
  tem_mais: boolean
  ate_onde: string | null
  linhas: LinhaHistorico[]
}

/** Quantos eventos o servidor lê por vez (antes de juntar em linhas). */
const POR_PAGINA = 200

const data = (iso: string) => new Date(iso.replace(' ', 'T'))
const dia = (d: Date) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
const hora = (d: Date) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

/** "23/12, 14:02" ou, para o que levou um tempo, "23/12, 14:02 a 14:11". */
export function quandoFoi(de: string, ate: string) {
  const a = data(de)
  const b = data(ate)
  if (isNaN(a.getTime()) || isNaN(b.getTime())) return ate
  if (dia(a) !== dia(b)) return `${dia(a)}, ${hora(a)} a ${dia(b)}, ${hora(b)}`
  if (hora(a) === hora(b)) return `${dia(b)}, ${hora(b)}`
  return `${dia(a)}, ${hora(a)} a ${hora(b)}`
}

const ORIGEM: Record<string, string> = {
  pessoa_disse: 'você pediu',
  agente_deduziu: 'ideia do agente',
  importado: 'veio de outro app',
}
const EXECUTADO: Record<string, string> = {
  pessoa: 'feito por você',
  agente: 'feito pelo agente',
  juntos: 'feito juntos',
}

/** O que se sabe de por que isto foi feito, em pedaços curtos. */
function porQue(x: Pick<EventoHistorico, 'origem' | 'executado_por' | 'sessao'>) {
  const partes: string[] = []
  if (x.origem && ORIGEM[x.origem]) partes.push(ORIGEM[x.origem])
  if (x.executado_por && EXECUTADO[x.executado_por]) partes.push(EXECUTADO[x.executado_por])
  if (x.sessao) partes.push(`na conversa "${x.sessao}"`)
  return partes
}

export function ActivityPage() {
  const [params, setParams] = useSearchParams()
  const filtro = params.get('quem') || 'todos'
  const [linhas, setLinhas] = useState<LinhaHistorico[]>([])
  const [temMais, setTemMais] = useState(false)
  const [ateOnde, setAteOnde] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [agentes, setAgentes] = useState<AgentRow[]>([])
  const [abertas, setAbertas] = useState<Set<string>>(new Set())
  const [ocupado, setOcupado] = useState(false)
  const pedido = useRef(0)

  const buscar = useCallback(
    async (antes?: string | null) => {
      const entrada: Record<string, unknown> = { em_linhas: true, limite: POR_PAGINA }
      if (filtro === 'voce') entrada.quem = 'pessoa'
      else if (filtro === 'agentes') entrada.quem = 'agentes'
      else if (filtro !== 'todos') entrada.agente_id = filtro
      if (antes) entrada.antes = antes
      const res = await op<Pagina>('ver_historico', entrada)
      return res.resultado as Pagina
    },
    [filtro],
  )

  const carregar = useCallback(async () => {
    const meu = ++pedido.current
    const pagina = await buscar()
    if (meu !== pedido.current) return
    setLinhas(pagina.linhas)
    setTemMais(pagina.tem_mais)
    setAteOnde(pagina.ate_onde)
    setCarregando(false)
  }, [buscar])

  useEffect(() => {
    setCarregando(true)
    carregar().catch((e: Error) => {
      setCarregando(false)
      toast.error(e.message)
    })
    const h = () => carregar().catch(() => {})
    window.addEventListener('pegada:mudou', h)
    return () => window.removeEventListener('pegada:mudou', h)
  }, [carregar])

  useEffect(() => {
    pb.collection('agents')
      .getFullList<AgentRow>({ sort: 'created', fields: 'id,name' })
      .then(setAgentes)
      .catch(() => {})
  }, [])

  const maisAntigos = async () => {
    setOcupado(true)
    try {
      const pagina = await buscar(ateOnde)
      // um lote cortado pela página anterior já veio inteiro nela
      const jaTem = new Set(linhas.map((l) => l.lote).filter(Boolean))
      setLinhas([...linhas, ...pagina.linhas.filter((l) => !l.lote || !jaTem.has(l.lote))])
      setTemMais(pagina.tem_mais)
      setAteOnde(pagina.ate_onde)
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setOcupado(false)
    }
  }

  const escolher = (valor: string) => {
    const novo = new URLSearchParams(params)
    if (valor === 'todos') novo.delete('quem')
    else novo.set('quem', valor)
    setParams(novo, { replace: true })
  }

  const abrir = (id: string) => {
    const novo = new Set(abertas)
    if (novo.has(id)) novo.delete(id)
    else novo.add(id)
    setAbertas(novo)
  }

  const agir = async (fn: () => Promise<string>) => {
    setOcupado(true)
    try {
      toast.success(await fn())
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      await carregar().catch(() => {})
      window.dispatchEvent(new Event('pegada:mudou'))
      setOcupado(false)
    }
  }

  const desfazerUm = (e: EventoHistorico) => agir(() => desfazer(e.id).then(() => 'Desfeito'))

  /** O lote se desfaz de uma vez; a sequência, um gesto de cada vez, do último ao primeiro. */
  const desfazerTudo = (l: LinhaHistorico) =>
    agir(async () => {
      if (l.tipo === 'lote' && l.lote) {
        const r = await desfazerLote(l.lote)
        return r.desfeitos === 1 ? 'Desfeita 1 mudança' : `Desfeitas ${r.desfeitos} mudanças`
      }
      let feitos = 0
      for (const e of l.eventos) {
        if (e.desfeito_em) continue
        try {
          await desfazer(e.id)
          feitos++
        } catch (err) {
          throw new Error(
            feitos
              ? `Desfiz ${feitos} e parei: ${(err as Error).message}`
              : (err as Error).message,
          )
        }
      }
      return feitos === 1 ? 'Desfeita 1 mudança' : `Desfeitas ${feitos} mudanças`
    })

  const nomeDoAgente = (l: Pick<LinhaHistorico, 'agente_id' | 'agente'>) =>
    l.agente || agentes.find((a) => a.id === l.agente_id)?.name || 'Agente'

  const quem = (l: LinhaHistorico) => {
    const proposta = l.quantos === 1 && !!l.eventos[0].proposta_id
    if (l.quem === 'pessoa')
      return l.agente_id && proposta ? `Você (proposta de ${nomeDoAgente(l)})` : 'Você'
    if (l.quem === 'ia_embutida') return 'Você, com sugestão da IA'
    return proposta ? `${nomeDoAgente(l)} (você confirmou na conversa)` : nomeDoAgente(l)
  }

  const filtros = [
    { valor: 'todos', nome: 'Tudo' },
    { valor: 'voce', nome: 'Você' },
    ...(agentes.length > 1 ? [{ valor: 'agentes', nome: 'Agentes' }] : []),
    ...agentes.map((a) => ({ valor: a.id, nome: a.name })),
  ]
  const semFiltro = agentes.length === 0

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
      <header>
        <h1 className="text-2xl font-semibold">Histórico</h1>
        <p className="text-muted-foreground">
          O que foi feito no seu método, por você ou por agentes, e por quê. O que foi feito de uma
          vez ocupa uma linha, que abre. Quase tudo se desfaz.
        </p>
      </header>

      {!semFiltro && (
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label="Mostrar o que foi feito por"
        >
          {filtros.map((f) => (
            <button
              key={f.valor}
              type="button"
              onClick={() => escolher(f.valor)}
              aria-pressed={f.valor === filtro}
              className={cn(
                'inline-flex min-h-11 items-center gap-2 rounded-lg border px-3.5 text-[13px] transition-colors',
                f.valor === filtro
                  ? 'border-border bg-muted text-foreground'
                  : 'border-border text-muted-foreground hover:text-foreground',
              )}
            >
              {f.valor === 'voce' && <Ponto />}
              {f.valor !== 'voce' && f.valor !== 'todos' && <Losango />}
              {f.nome}
            </button>
          ))}
        </div>
      )}

      <section aria-label="O que foi feito">
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {linhas.length === 0 && (
            <li className="p-4 text-sm text-muted-foreground">
              {carregando
                ? 'Lendo o histórico…'
                : filtro === 'todos'
                  ? 'Nada ainda.'
                  : 'Nada feito por aqui ainda.'}
            </li>
          )}
          {linhas.map((l) => {
            const grupo = l.quantos > 1
            const aberta = abertas.has(l.id)
            const tudoDesfeito = l.desfeitos === l.quantos
            const ehDesfazer = l.eventos.every((e) => e.operacao === 'desfazer')
            const detalhes = porQue(l)
            const cabeca = (
              <>
                <p
                  className={cn(
                    'text-sm',
                    tudoDesfeito && 'text-muted-foreground line-through',
                  )}
                >
                  {l.resumo}
                </p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                  {l.quem === 'agente' ? <Losango /> : <Ponto />}
                  <span>{quem(l)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{quandoFoi(l.de, l.ate)}</span>
                  {detalhes.map((d) => (
                    <span key={d} className="contents">
                      <span aria-hidden="true">·</span>
                      <span>{d}</span>
                    </span>
                  ))}
                  {grupo && l.desfeitos > 0 && !tudoDesfeito && (
                    <span className="contents">
                      <span aria-hidden="true">·</span>
                      <span>
                        {l.desfeitos} de {l.quantos} desfeitos
                      </span>
                    </span>
                  )}
                </p>
                {l.motivo ? (
                  <p className="mt-1 text-xs text-foreground/80">Por quê: {l.motivo}</p>
                ) : (
                  l.motivos > 1 && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {l.motivos} motivos diferentes. Abra para ver cada um.
                    </p>
                  )
                )}
              </>
            )
            return (
              <li key={l.id} data-linha={l.tipo}>
                <div className="flex items-start justify-between gap-3 p-3">
                  {grupo ? (
                    <button
                      type="button"
                      onClick={() => abrir(l.id)}
                      aria-expanded={aberta}
                      className="flex min-w-0 flex-1 items-start gap-2 text-left"
                    >
                      <ChevronRight
                        aria-hidden="true"
                        className={cn(
                          'mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform',
                          aberta && 'rotate-90',
                        )}
                      />
                      <span className="block min-w-0">{cabeca}</span>
                    </button>
                  ) : (
                    <div className="min-w-0 flex-1 pl-6">{cabeca}</div>
                  )}
                  {!tudoDesfeito && !ehDesfazer && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={ocupado}
                      onClick={() => (grupo ? desfazerTudo(l) : desfazerUm(l.eventos[0]))}
                    >
                      {grupo ? 'Desfazer tudo' : 'Desfazer'}
                    </Button>
                  )}
                </div>
                {grupo && aberta && (
                  <ul className="divide-y divide-border border-t border-border bg-muted/30 pl-9">
                    {l.eventos.map((e) => {
                      const desfeito = !!e.desfeito_em
                      // o que a linha já disse não se repete em cada item
                      const meu = porQue({
                        origem: l.origem ? null : e.origem,
                        executado_por: l.executado_por ? null : e.executado_por,
                        sessao: l.sessao ? null : e.sessao,
                      })
                      return (
                        <li key={e.id} className="flex items-start justify-between gap-3 py-2 pr-3">
                          <div className="min-w-0">
                            <p
                              className={cn(
                                'text-sm',
                                desfeito && 'text-muted-foreground line-through',
                              )}
                            >
                              {e.resumo}
                            </p>
                            {(meu.length > 0 || (!l.motivo && e.motivo)) && (
                              <p className="text-xs text-muted-foreground">
                                {[...meu, !l.motivo && e.motivo ? `Por quê: ${e.motivo}` : '']
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                            )}
                          </div>
                          {!desfeito && e.operacao !== 'desfazer' && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={ocupado}
                              onClick={() => desfazerUm(e)}
                            >
                              Desfazer
                            </Button>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
        {temMais && (
          <div className="mt-3 flex justify-center">
            <Button variant="outline" disabled={ocupado} onClick={maisAntigos}>
              Ver mais antigos
            </Button>
          </div>
        )}
      </section>

      <p className="text-sm text-muted-foreground">
        Para ligar ou desligar um agente, abra{' '}
        <Link to="/agentes" className="font-medium underline underline-offset-4">
          Agentes de IA
        </Link>
        .
      </p>
    </div>
  )
}
