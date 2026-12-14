import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import pb from '@/lib/pocketbase/client'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { desfazer } from '@/lib/pegada/api'

// PEGADA — Histórico: o que cada um fez (pessoa, IA embutida, agentes), com
// desfazer. As propostas que esperam decisão ficam na Caixa, e o acesso de
// cada agente em Agentes de IA (/agentes).

interface AuditRow {
  id: string
  actor_type: 'pessoa' | 'ia_embutida' | 'agente'
  agent_id: string
  op: string
  summary: string
  undo_of: string
  proposal_id: string
  undone_at: string
  created: string
}

interface AgentRow {
  id: string
  name: string
}

const quando = (iso: string) => {
  const d = new Date(iso.replace(' ', 'T'))
  return isNaN(d.getTime())
    ? iso
    : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
}

export function ActivityPage() {
  const [eventos, setEventos] = useState<AuditRow[]>([])
  const [agentes, setAgentes] = useState<AgentRow[]>([])
  const [ocupado, setOcupado] = useState(false)

  const carregar = useCallback(async () => {
    const [ev, ag] = await Promise.all([
      pb.collection('audit_events').getList<AuditRow>(1, 50, { sort: '-created' }),
      pb.collection('agents').getFullList<AgentRow>({ sort: '-created' }),
    ])
    setEventos(ev.items)
    setAgentes(ag)
  }, [])

  useEffect(() => {
    carregar().catch((e: Error) => toast.error(e.message))
    const h = () => carregar().catch(() => {})
    window.addEventListener('pegada:mudou', h)
    return () => window.removeEventListener('pegada:mudou', h)
  }, [carregar])

  const nomeDoAgente = (id: string) => agentes.find((a) => a.id === id)?.name || 'Agente'
  const quem = (e: AuditRow) =>
    e.actor_type === 'pessoa'
      ? e.agent_id
        ? `Você (proposta de ${nomeDoAgente(e.agent_id)})`
        : 'Você'
      : e.actor_type === 'ia_embutida'
        ? 'Você, com sugestão da IA'
        : e.proposal_id
          ? `${nomeDoAgente(e.agent_id)} (você confirmou na conversa)`
          : nomeDoAgente(e.agent_id)

  const agir = async (fn: () => Promise<unknown>, ok: string) => {
    setOcupado(true)
    try {
      await fn()
      toast.success(ok)
      await carregar()
      window.dispatchEvent(new Event('pegada:mudou'))
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setOcupado(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-10 p-4 sm:p-6">
      <header>
        <h1 className="text-2xl font-semibold">Histórico</h1>
        <p className="text-muted-foreground">
          Tudo o que foi feito no seu método, por você, pela IA ou por agentes. Quase tudo se
          desfaz.
        </p>
      </header>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">O que foi feito</h2>
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {eventos.length === 0 && (
            <li className="p-4 text-sm text-muted-foreground">Nada ainda.</li>
          )}
          {eventos.map((e) => {
            const desfeito = !!e.undone_at
            return (
              <li key={e.id} className="flex items-start justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p
                    className={desfeito ? 'text-sm text-muted-foreground line-through' : 'text-sm'}
                  >
                    {e.summary}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {quem(e)} · {quando(e.created)}
                  </p>
                </div>
                {!desfeito && e.op !== 'desfazer' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={ocupado}
                    onClick={() => agir(() => desfazer(e.id), 'Desfeito')}
                  >
                    Desfazer
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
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
