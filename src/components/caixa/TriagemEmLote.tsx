// PEGADA — triagem em lote da Caixa. Para quando muita coisa chegou de uma
// vez (uma importação de outro app): a pessoa vê as capturas agrupadas por
// origem, marca grupos inteiros ou itens, e descarta ou transforma em avanços
// de uma vez. Cada lote aparece no Histórico e pode ser desfeito inteiro.
// O que pede decisão de verdade continua indo um por vez.
import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { CaptureItem, Project } from '@/types/execution'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { desfazerLote, lote, type LoteItem } from '@/lib/pegada/api'
import { agruparPorOrigem, lerOrigem, primeiraLinha } from '@/lib/origemDaCaptura'
import { projectService } from '@/services/projectService'
import { notificarMudanca } from '@/services/actionService'
import { cn } from '@/lib/utils'

/** O servidor aceita até 50 operações por lote. */
const POR_LOTE = 50
const VISIVEIS_POR_GRUPO = 5
const SEM_RESULTADO = 'livre'

interface Props {
  pendentes: CaptureItem[]
  onMudou: () => void
  onSair: () => void
}

async function emLotes(operacoes: LoteItem[]): Promise<string[]> {
  const ids: string[] = []
  for (let i = 0; i < operacoes.length; i += POR_LOTE) {
    const res = await lote(operacoes.slice(i, i + POR_LOTE))
    ids.push(res.lote_id)
  }
  return ids
}

export function TriagemEmLote({ pendentes, onMudou, onSair }: Props) {
  const grupos = useMemo(() => agruparPorOrigem(pendentes), [pendentes])
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set())
  const [abertos, setAbertos] = useState<Set<string>>(new Set())
  const [inteiros, setInteiros] = useState<Set<string>>(new Set())
  const [ocupado, setOcupado] = useState(false)
  const [resultados, setResultados] = useState<Project[]>([])
  const [resultadoId, setResultadoId] = useState(SEM_RESULTADO)

  useEffect(() => {
    let vivo = true
    projectService
      .list()
      .then((ps) => {
        if (vivo) setResultados(ps.filter((p) => p.status === 'ativo' || p.status === 'rascunho'))
      })
      .catch(() => {
        // Sem a lista, os avanços nascem livres: a triagem não para por isso.
      })
    return () => {
      vivo = false
    }
  }, [])

  // O que foi decidido em outro lugar sai da seleção.
  const selecionadas = useMemo(() => pendentes.filter((c) => marcadas.has(c.id)), [pendentes, marcadas])
  const n = selecionadas.length
  const capturas = (q: number) => (q === 1 ? '1 captura' : `${q} capturas`)

  const alternar = (ids: string[], marcar: boolean) =>
    setMarcadas((atual) => {
      const novo = new Set(atual)
      for (const id of ids) {
        if (marcar) novo.add(id)
        else novo.delete(id)
      }
      return novo
    })
  const alternarEm = (conjunto: Set<string>, chave: string) => {
    const novo = new Set(conjunto)
    if (novo.has(chave)) novo.delete(chave)
    else novo.add(chave)
    return novo
  }

  const executar = async (operacoes: LoteItem[], feito: string, falha: string) => {
    if (ocupado || operacoes.length === 0) return
    setOcupado(true)
    const lotes: string[] = []
    try {
      lotes.push(...(await emLotes(operacoes)))
      setMarcadas(new Set())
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
    } catch (e) {
      // Lote é tudo ou nada: o pedaço que falhou não gravou nada.
      toast.error(e instanceof Error ? e.message : falha)
    } finally {
      setOcupado(false)
      onMudou()
      notificarMudanca()
    }
  }

  const descartar = () =>
    executar(
      selecionadas.map((c) => ({ op: 'descartar_captura', entrada: { captura_id: c.id } })),
      n === 1 ? '1 captura descartada.' : `${n} capturas descartadas.`,
      'Não foi possível descartar.',
    )

  const virarAvancos = () => {
    const destino = resultados.find((r) => r.id === resultadoId)
    return executar(
      selecionadas.map((c) => ({
        op: 'processar_captura',
        entrada: {
          captura_id: c.id,
          destino: 'avanco',
          dados: {
            tipo: 'acao',
            titulo: primeiraLinha(c.raw_text) || undefined,
            resultado_id: destino?.id,
          },
        },
      })),
      (n === 1 ? '1 captura virou avanço' : `${n} capturas viraram avanços`) +
        (destino ? ` de "${destino.title}".` : ' livres.'),
      'Não foi possível criar os avanços.',
    )
  }

  return (
    <section aria-label="Triagem em lote" className="space-y-4" data-triagem-em-lote>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-prose text-sm text-muted-foreground">
          Marque o que tem o mesmo destino e resolva de uma vez. O que pede uma decisão de verdade, deixe para
          decidir um por vez.
        </p>
        <Button type="button" variant="outline" className="min-h-11" onClick={onSair}>
          Voltar para um por vez
        </Button>
      </div>

      <ul className="space-y-3">
        {grupos.map((g) => {
          const chave = g.origem || '(sem origem)'
          const ids = g.itens.map((c) => c.id)
          const marcadasNoGrupo = ids.filter((id) => marcadas.has(id)).length
          const estado = marcadasNoGrupo === 0 ? false : marcadasNoGrupo === ids.length ? true : 'indeterminate'
          const aberto = abertos.has(chave)
          const visiveis = inteiros.has(chave) ? g.itens : g.itens.slice(0, VISIVEIS_POR_GRUPO)
          const nome = g.origem || 'Capturadas por você'
          return (
            <li key={chave} className="rounded-[20px] border border-border bg-card" data-grupo-de-capturas={chave}>
              <div className="flex min-h-14 items-center gap-3 px-4">
                <Checkbox
                  checked={estado}
                  onCheckedChange={(v) => alternar(ids, v === true)}
                  aria-label={`Marcar todas de ${nome}`}
                  className="h-5 w-5"
                />
                <button
                  type="button"
                  aria-expanded={aberto}
                  onClick={() => setAbertos((a) => alternarEm(a, chave))}
                  className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-[15px] font-medium text-foreground">{nome}</span>
                    <span className="block text-[13px] text-muted-foreground">
                      {capturas(ids.length)}
                      {marcadasNoGrupo > 0 && ` · ${marcadasNoGrupo === ids.length ? 'todas marcadas' : `${marcadasNoGrupo} marcadas`}`}
                    </span>
                  </span>
                  <ChevronDown
                    className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', aberto && 'rotate-180')}
                    aria-hidden="true"
                  />
                </button>
              </div>
              {aberto && (
                <div className="border-t border-border px-4 py-2">
                  <ul>
                    {visiveis.map((c) => {
                      const texto = primeiraLinha(c.raw_text, 120) || '(captura vazia)'
                      const temMais = lerOrigem(c.raw_text).texto.trim().length > texto.length
                      return (
                        <li key={c.id}>
                          <label className="flex min-h-11 cursor-pointer items-center gap-3 py-1.5">
                            <Checkbox
                              checked={marcadas.has(c.id)}
                              onCheckedChange={(v) => alternar([c.id], v === true)}
                              className="h-5 w-5"
                            />
                            <span className="min-w-0 break-words text-[15px] text-foreground">
                              {texto}
                              {temMais && '…'}
                            </span>
                          </label>
                        </li>
                      )
                    })}
                  </ul>
                  {g.itens.length > visiveis.length && (
                    <Button
                      type="button"
                      variant="ghost"
                      className="min-h-11 px-0 text-sm text-muted-foreground"
                      onClick={() => setInteiros((a) => alternarEm(a, chave))}
                    >
                      Mostrar as {g.itens.length}
                    </Button>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>

      {/* A barra de ação só aparece com algo marcado e acompanha a rolagem. */}
      {n > 0 && (
        <div
          role="region"
          aria-label="O que fazer com as marcadas"
          className="sticky bottom-20 z-10 space-y-2 rounded-[20px] border border-border bg-card p-3 shadow-lg lg:bottom-4"
          data-barra-da-triagem
        >
          <div className="flex items-center justify-between gap-2 pl-1">
            <p className="text-sm font-medium text-foreground" aria-live="polite">
              {capturas(n)} {n === 1 ? 'marcada' : 'marcadas'}
            </p>
            <Button
              type="button"
              variant="ghost"
              className="min-h-11 text-muted-foreground"
              disabled={ocupado}
              onClick={() => setMarcadas(new Set())}
            >
              Desmarcar
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              className="min-h-11 gap-1.5"
              disabled={ocupado}
              onClick={() => void descartar()}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Descartar
            </Button>
            <Button type="button" className="min-h-11" disabled={ocupado} onClick={() => void virarAvancos()}>
              Virar avanços
            </Button>
            <Select value={resultadoId} onValueChange={setResultadoId}>
              <SelectTrigger
                aria-label="Para alcançar qual resultado"
                className="min-h-11 w-full bg-card sm:w-auto sm:min-w-48"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={SEM_RESULTADO}>Livres, sem resultado</SelectItem>
                {resultados.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    Para: {r.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}
    </section>
  )
}
