// PEGADA — o Rastro: o caderno do caminho de um Resultado, de uma Vontade ou
// de uma Responsabilidade. Junta o que ficou de cada avanço concluído e as
// anotações soltas (ideia, reflexão, aprendizado), do mais novo ao mais antigo.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Search, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { op } from '@/lib/pegada/api'
import { tempoCurto } from '@/lib/pegada/dia'
import { fichaDoAvanco, fichaDoResultado } from '@/lib/pegada/enderecos'
import { formatCalendarDay } from '@/lib/datetime'
import { usePegadaMudou } from '@/lib/pegada/useMudou'

export interface EntradaDoRastro {
  id: string
  origem: 'avanco' | 'anotacao'
  quando: string
  texto: string
  avanco: { id: string; numero: number | null; titulo: string } | null
  resultado: { id: string; titulo: string } | null
  de: string | null
  levou_minutos: number
}

type Lugar = { resultado_id: string } | { vontade_id: string } | { responsabilidade_id: string }

const semAcento = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')

const MOSTRA = 5

export function Rastro({
  lugar,
  podeAnotar = true,
  recarregar,
}: {
  lugar: Lugar
  podeAnotar?: boolean
  /** Muda quando a ficha recarrega: o rastro acompanha. */
  recarregar?: unknown
}) {
  const [entradas, setEntradas] = useState<EntradaDoRastro[]>([])
  const [texto, setTexto] = useState('')
  const [busca, setBusca] = useState('')
  const [tudo, setTudo] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const chave = JSON.stringify(lugar)

  const carregar = useCallback(async () => {
    try {
      const r = await op<{ rastro: EntradaDoRastro[] }>('ver_rastro', { ...JSON.parse(chave), limite: 200 })
      setEntradas(r.resultado?.rastro || [])
    } catch {
      setEntradas([])
    }
  }, [chave])

  useEffect(() => {
    void carregar()
  }, [carregar, recarregar])
  usePegadaMudou(carregar)

  const anotar = async () => {
    const t = texto.trim()
    if (!t) return
    setSalvando(true)
    try {
      await op('anotar', { ...JSON.parse(chave), texto: t }, { desfazer: true, onDesfeito: () => void carregar() })
      setTexto('')
      await carregar()
    } finally {
      setSalvando(false)
    }
  }

  const remover = async (id: string) => {
    await op('remover_anotacao', { anotacao_id: id }, { desfazer: true, onDesfeito: () => void carregar() })
    await carregar()
  }

  const filtradas = useMemo(() => {
    const b = semAcento(busca.trim())
    if (!b) return entradas
    return entradas.filter((e) => semAcento(`${e.texto} ${e.avanco?.titulo || ''}`).includes(b))
  }, [entradas, busca])
  const visiveis = tudo || busca.trim() ? filtradas : filtradas.slice(0, MOSTRA)

  return (
    <section aria-label="Rastro" data-rastro className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[17px] font-semibold text-foreground">
          Rastro{entradas.length ? ` · ${entradas.length}` : ''}
        </h2>
        <p className="text-[13px] text-muted-foreground">O que ficou pelo caminho</p>
      </div>

      {podeAnotar && (
        <div className="flex items-end gap-2">
          <textarea
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            rows={1}
            maxLength={3000}
            aria-label="Anotar no rastro"
            placeholder="Anotar uma ideia, uma reflexão, um aprendizado"
            className="min-h-11 w-full resize-none rounded-xl border border-input bg-background px-3 py-2.5 text-[15px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                void anotar()
              }
            }}
          />
          <Button onClick={() => void anotar()} disabled={!texto.trim() || salvando} className="min-h-11 shrink-0">
            Anotar
          </Button>
        </div>
      )}

      {entradas.length > MOSTRA && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            aria-label="Buscar no rastro"
            placeholder="Buscar no rastro"
            className="min-h-11 w-full rounded-xl border border-input bg-background pl-9 pr-3 text-[15px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
      )}

      {entradas.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border bg-muted/50 p-4 text-sm text-muted-foreground">
          Ainda sem rastro. Ao concluir um avanço, responda "O que ficou?", ou anote aqui uma ideia.
        </p>
      ) : visiveis.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nada no rastro com esse texto.</p>
      ) : (
        <ol className="space-y-2">
          {visiveis.map((e) => (
            <li key={`${e.origem}-${e.id}`} className="rounded-xl border border-border bg-card p-3.5" data-rastro-entrada={e.origem}>
              <p className="whitespace-pre-wrap text-[15px] text-foreground">{e.texto}</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
                <span>{formatCalendarDay(e.quando)}</span>
                {e.avanco ? (
                  <Link to={fichaDoAvanco(e.avanco.id)} className="min-w-0 truncate underline-offset-4 hover:underline">
                    {e.origem === 'avanco' ? 'ficou de ' : 'sobre '}
                    {e.avanco.titulo}
                  </Link>
                ) : (
                  <span>anotação</span>
                )}
                {e.resultado && (
                  <Link to={fichaDoResultado(e.resultado.id)} className="min-w-0 truncate underline-offset-4 hover:underline">
                    em {e.resultado.titulo}
                  </Link>
                )}
                {e.levou_minutos > 0 && <span>levou {tempoCurto(e.levou_minutos)}</span>}
                {e.de && <span>por {e.de}</span>}
                {e.origem === 'anotacao' && !e.de && podeAnotar && (
                  <button
                    type="button"
                    aria-label="Remover anotação"
                    onClick={() => void remover(e.id)}
                    className="ml-auto flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
      {!tudo && !busca.trim() && filtradas.length > MOSTRA && (
        <Button variant="ghost" onClick={() => setTudo(true)} className="min-h-11 text-sm">
          Ver tudo ({filtradas.length})
        </Button>
      )}
    </section>
  )
}

export default Rastro
