// PEGADA — o que o agente fez hoje, à vista em Hoje. Mostra só a última coisa,
// com "Desfazer" e o caminho para o Histórico: a pessoa conversa com o agente
// fora do app e confere aqui, sem precisar procurar.
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bot } from 'lucide-react'
import { toast } from 'sonner'
import pb from '@/lib/pocketbase/client'
import { Button } from '@/components/ui/button'
import { desfazer } from '@/lib/pegada/api'
import { usePegadaMudou } from '@/lib/pegada/useMudou'

interface Evento {
  id: string
  agent_id: string
  op: string
  summary: string
}

// Estes se resolvem na Lixeira ou na ficha do resultado, não com "Desfazer".
const SEM_DESFAZER = [
  'excluir',
  'restaurar',
  'compartilhar_resultado',
  'remover_participante',
  'sair_do_resultado',
  'responder_convite',
]

export function AgenteHoje() {
  const [evento, setEvento] = useState<Evento | null>(null)
  const [nome, setNome] = useState('Seu agente')
  const [ocupado, setOcupado] = useState(false)

  const carregar = useCallback(async () => {
    const inicio = new Date()
    inicio.setHours(0, 0, 0, 0)
    const desde = inicio.toISOString().replace('T', ' ')
    try {
      const r = await pb.collection('audit_events').getList<Evento>(1, 1, {
        filter: `actor_type = 'agente' && op != 'desfazer' && undone_at = '' && created >= '${desde}'`,
        sort: '-created',
      })
      const ev = r.items[0] || null
      setEvento(ev)
      if (ev?.agent_id) {
        const ag = await pb.collection('agents').getOne<{ name: string }>(ev.agent_id)
        setNome(ag.name || 'Seu agente')
      }
    } catch {
      setEvento(null)
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])
  usePegadaMudou(carregar)

  if (!evento) return null

  const voltar = async () => {
    setOcupado(true)
    try {
      await desfazer(evento.id)
      toast.success('Desfeito')
      window.dispatchEvent(new Event('pegada:mudou'))
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setOcupado(false)
    }
  }

  return (
    <div
      data-agente-hoje
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-border bg-card px-4 py-2"
    >
      <div className="flex min-w-0 flex-1 basis-full items-start gap-3 pt-2 sm:basis-0 sm:items-center sm:pt-0">
        <Bot className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground sm:mt-0" aria-hidden="true" />
        <p className="min-w-0 flex-1 text-sm text-foreground">
          <span className="font-medium">{nome}:</span> {evento.summary}
        </p>
      </div>
      <div className="-ml-3 flex items-center gap-1 sm:ml-0">
        {!SEM_DESFAZER.includes(evento.op) && (
          <Button variant="ghost" className="min-h-11 text-sm" disabled={ocupado} onClick={voltar}>
            Desfazer
          </Button>
        )}
        <Button asChild variant="ghost" className="min-h-11 text-sm">
          <Link to="/historico">Ver tudo</Link>
        </Button>
      </div>
    </div>
  )
}

export default AgenteHoje
