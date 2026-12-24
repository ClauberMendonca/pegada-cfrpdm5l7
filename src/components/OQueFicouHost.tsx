// PEGADA — depois de concluir, uma barra que não trava: "O que ficou?" e
// "Levou quanto?". As duas respostas são opcionais; o que ficou sobe para o
// rastro do Resultado e o tempo soma na Revisão.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { TEMPOS_RAPIDOS } from '@/lib/pegada/dia'
import { actionService } from '@/services/actionService'

interface Pedido {
  id: string
  title: string
  trail?: string
  minutos?: number
  /** Aberta pela pessoa: não some sozinha. */
  fixo?: boolean
}

const SOME_EM_MS = 15000

export function OQueFicouHost() {
  const [pedido, setPedido] = useState<Pedido | null>(null)
  const [texto, setTexto] = useState('')
  const [minutos, setMinutos] = useState<number | undefined>(undefined)
  const [salvando, setSalvando] = useState(false)
  const tocou = useRef(false)

  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent<Pedido>).detail
      if (!d?.id) return
      tocou.current = Boolean(d.fixo)
      setTexto(d.trail || '')
      setMinutos(d.minutos || undefined)
      setPedido(d)
    }
    window.addEventListener('pegada:concluiu', h)
    return () => window.removeEventListener('pegada:concluiu', h)
  }, [])

  // Sem toque, a barra sai sozinha: concluir continua sendo um toque só.
  useEffect(() => {
    if (!pedido || pedido.fixo) return
    const t = window.setTimeout(() => {
      if (!tocou.current) setPedido(null)
    }, SOME_EM_MS)
    return () => window.clearTimeout(t)
  }, [pedido])

  const guardar = useCallback(async () => {
    if (!pedido) return
    setSalvando(true)
    try {
      await actionService.registrarOQueFicou(pedido.id, texto, minutos)
      setPedido(null)
    } finally {
      setSalvando(false)
    }
  }, [pedido, texto, minutos])

  if (!pedido) return null
  const nada = !texto.trim() && minutos === undefined

  return (
    <div
      role="region"
      aria-label="O que ficou deste avanço"
      data-o-que-ficou
      className={cn(
        'fixed inset-x-3 z-50 mx-auto max-w-[520px] rounded-2xl border border-border bg-card p-4 shadow-lg',
        'bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] lg:bottom-6',
      )}
      onPointerDown={() => (tocou.current = true)}
      onKeyDown={() => (tocou.current = true)}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 text-sm text-muted-foreground">
          <Check className="mr-1 inline h-4 w-4 text-pegada-success" aria-hidden />
          <span className="font-medium text-foreground">{pedido.title}</span>
        </p>
        <button
          type="button"
          aria-label="Fechar"
          onClick={() => setPedido(null)}
          className="-mr-2 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <label className="mt-1 block text-[15px] font-semibold text-foreground" htmlFor="o-que-ficou-texto">
        O que ficou?
      </label>
      <textarea
        id="o-que-ficou-texto"
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        rows={2}
        maxLength={5000}
        placeholder="Um aprendizado, uma decisão, uma ideia. Vai para o rastro."
        className="mt-1.5 w-full resize-none rounded-xl border border-input bg-background px-3 py-2 text-[15px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !nada) void guardar()
        }}
      />
      <p className="mt-3 text-[13px] text-muted-foreground" id="levou-quanto">
        Levou quanto?
      </p>
      <div className="mt-1.5 flex flex-wrap gap-2" role="group" aria-labelledby="levou-quanto">
        {TEMPOS_RAPIDOS.map((t) => (
          <button
            key={t.minutos}
            type="button"
            aria-pressed={minutos === t.minutos}
            onClick={() => setMinutos(minutos === t.minutos ? undefined : t.minutos)}
            className={cn(
              'min-h-11 rounded-full border px-4 text-sm',
              minutos === t.minutos
                ? 'border-faisca-tinta bg-primary text-primary-foreground'
                : 'border-border bg-background text-foreground hover:bg-muted',
            )}
          >
            {t.nome}
          </button>
        ))}
      </div>
      <div className="mt-3 flex justify-end">
        <Button onClick={() => void guardar()} disabled={nada || salvando} className="min-h-11">
          Guardar
        </Button>
      </div>
    </div>
  )
}

export default OQueFicouHost
