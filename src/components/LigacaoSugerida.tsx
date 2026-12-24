// PEGADA — ligação sugerida: quando um agente deduz a que um avanço se liga,
// a ligação nasce como sugestão. Quem escolhe o fio é a pessoa: aqui ela
// confirma com um toque, ou troca escolhendo outro lugar numa lista.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { fichaDoAvanco } from '@/lib/pegada/enderecos'
import { actionService } from '@/services/actionService'
import { projectService } from '@/services/projectService'
import { responsibilityService } from '@/services/responsibilityService'
import { wishService } from '@/services/wishService'
import type { ActionItem, Project, Responsibility, Wish } from '@/types/execution'
import { cn } from '@/lib/utils'

const ACAO_CHEIA =
  'flex min-h-11 items-center rounded-md bg-secondary px-4 text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60'

/** A que o avanço está ligado, em uma linha: "Resultado: Casa reformada". */
export function alvoDaLigacao(a: ActionItem): string {
  const resultado = a.expand?.project_id
  if (resultado) {
    const estrategia = a.expand?.strategy_id
    return `Resultado: ${resultado.title}${estrategia ? `, pela estratégia ${estrategia.title}` : ''}`
  }
  if (a.expand?.wish_id) return `Vontade: ${a.expand.wish_id.title}`
  if (a.expand?.responsibility_id) return `Responsabilidade: ${a.expand.responsibility_id.title}`
  return ''
}

/** A ligação deste avanço ainda é uma sugestão do agente? */
export function ligacaoEhSugestao(a: ActionItem): boolean {
  return (
    Boolean(a.link_suggested) &&
    a.status !== 'feita' &&
    a.status !== 'cancelada' &&
    Boolean(a.project_id || a.responsibility_id || a.wish_id)
  )
}

type Alvo = { resultado?: string; responsabilidade?: string; vontade?: string }

interface FolhaProps {
  avanco: ActionItem | null
  onFechar: () => void
  /** Grava a troca. A folha fecha em seguida. */
  onTrocar: (a: ActionItem, alvo: Alvo) => void
}

/** A folha de troca: um toque em outro lugar do Mapa e a ligação muda. */
export function TrocarLigacao({ avanco, onFechar, onTrocar }: FolhaProps) {
  const [resultados, setResultados] = useState<Project[]>([])
  const [responsabilidades, setResponsabilidades] = useState<Responsibility[]>([])
  const [vontades, setVontades] = useState<Wish[]>([])
  const [carregou, setCarregou] = useState(false)
  const aberto = avanco !== null

  useEffect(() => {
    if (!aberto) return
    let vivo = true
    setCarregou(false)
    Promise.all([projectService.list(), responsibilityService.list(), wishService.list()])
      .then(([p, r, v]) => {
        if (!vivo) return
        setResultados(p.filter((x) => x.status === 'ativo' || x.status === 'futuro'))
        setResponsabilidades(r.filter((x) => x.status === 'ativa'))
        setVontades(v.filter((x) => x.status === 'ativa'))
      })
      .catch(() => {})
      .finally(() => {
        if (vivo) setCarregou(true)
      })
    return () => {
      vivo = false
    }
  }, [aberto])

  const grupos = useMemo(
    () =>
      [
        {
          titulo: 'Resultados',
          itens: resultados.map((r) => ({
            id: r.id,
            titulo: r.title,
            alvo: { resultado: r.id } as Alvo,
            atual: avanco?.project_id === r.id,
          })),
        },
        {
          titulo: 'Vontades',
          itens: vontades.map((v) => ({
            id: v.id,
            titulo: v.title,
            alvo: { vontade: v.id } as Alvo,
            atual: !avanco?.project_id && avanco?.wish_id === v.id,
          })),
        },
        {
          titulo: 'Responsabilidades',
          itens: responsabilidades.map((r) => ({
            id: r.id,
            titulo: r.title,
            alvo: { responsabilidade: r.id } as Alvo,
            atual: !avanco?.project_id && avanco?.responsibility_id === r.id,
          })),
        },
      ].filter((g) => g.itens.length > 0),
    [resultados, vontades, responsabilidades, avanco],
  )

  return (
    <Dialog open={aberto} onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="flex max-h-[85dvh] flex-col sm:max-w-md" data-trocar-ligacao>
        <DialogHeader>
          <DialogTitle>Trocar a ligação</DialogTitle>
          <DialogDescription>
            {avanco ? `“${avanco.title}” serve a quê? Um toque troca.` : ''}
          </DialogDescription>
        </DialogHeader>
        <div className="-mx-2 min-h-0 flex-1 space-y-4 overflow-y-auto px-2">
          {!carregou && <p className="py-6 text-center text-sm text-muted-foreground">Carregando…</p>}
          {carregou &&
            grupos.map((g) => (
              <section key={g.titulo} aria-label={g.titulo}>
                <p className="px-2 pb-1 text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {g.titulo}
                </p>
                <ul>
                  {g.itens.map((it) => (
                    <li key={it.id}>
                      <button
                        type="button"
                        disabled={it.atual}
                        onClick={() => avanco && onTrocar(avanco, it.alvo)}
                        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-2 py-1.5 text-left text-[15px] text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:hover:bg-transparent"
                      >
                        <span className="min-w-0 break-words">{it.titulo}</span>
                        {it.atual && <span className="shrink-0 text-[13px] text-muted-foreground">sugerida</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          {carregou && (
            <button
              type="button"
              onClick={() => avanco && onTrocar(avanco, {})}
              className="flex min-h-11 w-full items-center rounded-xl px-2 py-1.5 text-left text-[15px] text-muted-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Nenhuma: deixar o avanço livre
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

// Sobre uma zona que já tem o fundo cinza (o "Para quê" da ficha), o botão leva contorno.
const ACAO_COM_CONTORNO =
  'flex min-h-11 items-center rounded-md border border-input px-4 text-sm font-medium text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60'

interface BotoesProps {
  avanco: ActionItem
  ocupado?: boolean
  comContorno?: boolean
  onConfirmar: (a: ActionItem) => void
  onTrocar: (a: ActionItem) => void
}

/** Os dois toques: a ligação está certa, ou é outra. */
export function ConfirmarOuTrocar({ avanco, ocupado, comContorno, onConfirmar, onTrocar }: BotoesProps) {
  const ACAO = comContorno ? ACAO_COM_CONTORNO : ACAO_CHEIA
  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        className={ACAO}
        disabled={ocupado}
        aria-label={`Confirmar a ligação: ${avanco.title}`}
        onClick={() => onConfirmar(avanco)}
      >
        Confirmar
      </button>
      <button
        type="button"
        className={ACAO}
        disabled={ocupado}
        aria-label={`Trocar a ligação: ${avanco.title}`}
        onClick={() => onTrocar(avanco)}
      >
        Trocar
      </button>
    </div>
  )
}

/** Toda escrita da ligação passa por quem chama: grava, recarrega e avisa. */
type Gravar = (id: string, acao: () => Promise<unknown>, falha: string) => unknown

/** Estado e gestos comuns ao Hoje e à ficha. */
export function useLigacaoSugerida(gravar: Gravar) {
  const [trocando, setTrocando] = useState<ActionItem | null>(null)
  const confirmar = (a: ActionItem) =>
    void gravar(a.id, () => actionService.confirmarLigacao(a.id), 'Não foi possível confirmar a ligação')
  const trocar = (a: ActionItem, alvo: Alvo) => {
    setTrocando(null)
    void gravar(a.id, () => actionService.trocarLigacao(a.id, alvo), 'Não foi possível trocar a ligação')
  }
  return { trocando, setTrocando, confirmar, trocar }
}

interface ListaProps {
  itens: ActionItem[]
  ocupadoId: string | null
  gravar: Gravar
}

const MOSTRAR = 5

/** No Hoje: os avanços abertos cuja ligação o agente deduziu. */
export function LigacoesSugeridas({ itens, ocupadoId, gravar }: ListaProps) {
  const { trocando, setTrocando, confirmar, trocar } = useLigacaoSugerida(gravar)
  const [todas, setTodas] = useState(false)
  if (itens.length === 0) return null
  const visiveis = todas ? itens : itens.slice(0, MOSTRAR)
  return (
    <section aria-label="Ligações sugeridas" className="space-y-1" data-ligacoes-sugeridas>
      <div className="px-1 pb-1.5">
        <h2 className="text-[17px] font-semibold text-foreground">Ligações sugeridas</h2>
        <p className="text-sm text-muted-foreground">
          O agente ligou por dedução. Está certo, ou serve a outra coisa?
        </p>
      </div>
      <ul className="overflow-hidden rounded-2xl border border-border bg-card">
        {visiveis.map((a, i) => (
          <li
            key={a.id}
            className={cn('space-y-2 px-4 py-3', i > 0 && 'border-t border-border')}
            data-linha-de-ligacao
          >
            <Link to={fichaDoAvanco(a.id)} className="flex min-w-0 flex-col gap-0.5">
              <span className="break-words text-base font-medium leading-tight text-foreground">{a.title}</span>
              <span className="break-words text-[13px] text-muted-foreground">{alvoDaLigacao(a)}</span>
            </Link>
            <ConfirmarOuTrocar
              avanco={a}
              ocupado={ocupadoId !== null}
              onConfirmar={confirmar}
              onTrocar={setTrocando}
            />
          </li>
        ))}
      </ul>
      {itens.length > MOSTRAR && !todas && (
        <button
          type="button"
          onClick={() => setTodas(true)}
          className="min-h-11 px-1 text-sm text-muted-foreground underline underline-offset-4"
        >
          Ver as outras {itens.length - MOSTRAR}
        </button>
      )}
      <TrocarLigacao avanco={trocando} onFechar={() => setTrocando(null)} onTrocar={trocar} />
    </section>
  )
}

/** Na ficha do avanço, logo abaixo do fio. */
export function LigacaoSugeridaNaFicha({
  avanco,
  ocupado,
  gravar,
}: {
  avanco: ActionItem
  ocupado?: boolean
  gravar: Gravar
}) {
  const { trocando, setTrocando, confirmar, trocar } = useLigacaoSugerida(gravar)
  if (!ligacaoEhSugestao(avanco)) return null
  return (
    <div className="mt-3 space-y-2 border-t border-border pt-3" data-ligacao-sugerida>
      <p className="text-sm text-muted-foreground">
        Esta ligação foi sugerida pelo agente. Está certa?
      </p>
      <ConfirmarOuTrocar
        avanco={avanco}
        ocupado={ocupado}
        comContorno
        onConfirmar={confirmar}
        onTrocar={setTrocando}
      />
      <TrocarLigacao avanco={trocando} onFechar={() => setTrocando(null)} onTrocar={trocar} />
    </div>
  )
}
