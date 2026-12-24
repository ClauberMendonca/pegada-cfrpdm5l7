// PEGADA — Barra de comando: o campo onde a pessoa captura ou procura com as
// próprias palavras, de qualquer tela. É a entrada mais rápida do Pegada.
// - Escrever e enviar (seta, ⌘Enter ou Ctrl+Enter) guarda o texto na Caixa.
//   Com um agente ligado, é lá que ele encontra o pedido.
// - Escrever e escolher um item abre a ficha dele. Cada resultado mostra de
//   onde vem (o fio), para a pessoa reconhecer o item sem saber onde ele mora.
// Abre pela barra do topo (computador), pela lupa (celular), por Ctrl+K / ⌘K
// ou pela tecla "/".
import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowUp, Search } from 'lucide-react'
import { Command as Cmdk } from 'cmdk'
import { toast } from 'sonner'
import pb from '@/lib/pocketbase/client'
import { op } from '@/lib/pegada/api'
import { actionService, notificarMudanca } from '@/services/actionService'
import { captureService } from '@/services/captureService'
import { digitandoEmCampo } from '@/lib/pegada/lugar'
import { usePegadaMudou } from '@/lib/pegada/useMudou'
import { PegadaSimbolo } from '@/components/PegadaSimbolo'
import { cn } from '@/lib/utils'
import { Command, CommandGroup, CommandItem, CommandList } from '@/components/ui/command'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'

const EVENTO = 'pegada:buscar'

export function abrirBusca() {
  window.dispatchEvent(new Event(EVENTO))
}

interface Item {
  id: string
  titulo: string
  /** De onde vem: o degrau de cima, em uma linha. */
  fio: string
  to: string
}
interface Grupos {
  vontades: Item[]
  responsabilidades: Item[]
  resultados: Item[]
  estrategias: Item[]
  avancos: Item[]
  /** O que ficou de avanços concluídos: o rastro também se pesquisa. */
  rastro: Item[]
  capturas: Item[]
}
const VAZIO: Grupos = { vontades: [], responsabilidades: [], resultados: [], estrategias: [], avancos: [], rastro: [], capturas: [] }

interface MapaBusca {
  proposito: string
  vontades?: { id: string; titulo: string; contexto: string }[]
  responsabilidades: { id: string; titulo: string; contexto: string }[]
  resultados: {
    id: string
    titulo: string
    responsabilidade_id: string | null
    vontade_id?: string | null
    estrategias: { id: string; titulo: string }[]
  }[]
}

async function carregarTudo(): Promise<Grupos> {
  const [mapa, avancos, capturas] = await Promise.all([
    op<MapaBusca>('ver_mapa', {}).then((r) => r.resultado ?? null).catch(() => null),
    actionService.list().catch(() => []),
    op<{ capturas: { id: string; texto: string }[] }>('listar_capturas', { status: 'pendente', limite: 200 })
      .then((r) => r.resultado?.capturas ?? [])
      .catch(() => []),
  ])
  const respPorId = new Map((mapa?.responsabilidades ?? []).map((r) => [r.id, r.titulo]))
  const vontadePorId = new Map((mapa?.vontades ?? []).map((v) => [v.id, v.titulo]))
  const resultadoPorId = new Map((mapa?.resultados ?? []).map((r) => [r.id, r.titulo]))
  return {
    vontades: (mapa?.vontades ?? []).map((v) => ({
      id: v.id,
      titulo: v.titulo,
      fio: v.contexto === 'vida' ? 'Vida' : 'Trabalho',
      to: `/mapa/vontade/${encodeURIComponent(v.id)}`,
    })),
    responsabilidades: (mapa?.responsabilidades ?? []).map((r) => ({
      id: r.id,
      titulo: r.titulo,
      fio: r.contexto === 'vida' ? 'Vida' : 'Trabalho',
      to: `/mapa/responsabilidade/${encodeURIComponent(r.id)}`,
    })),
    resultados: (mapa?.resultados ?? []).map((r) => ({
      id: r.id,
      titulo: r.titulo,
      fio:
        (r.vontade_id && vontadePorId.get(r.vontade_id)) ||
        (r.responsabilidade_id && respPorId.get(r.responsabilidade_id)) ||
        'Resultado livre',
      to: `/mapa/resultado/${encodeURIComponent(r.id)}`,
    })),
    estrategias: (mapa?.resultados ?? []).flatMap((r) =>
      r.estrategias.map((s) => ({
        id: s.id,
        titulo: s.titulo,
        fio: r.titulo,
        to: `/mapa/resultado/${encodeURIComponent(r.id)}#estrategia-${s.id}`,
      })),
    ),
    avancos: avancos
      .filter((a) => a.status !== 'cancelada')
      .map((a) => ({
        id: a.id,
        titulo: a.title,
        fio:
          a.expand?.project_id?.title ||
          (a.project_id && resultadoPorId.get(a.project_id)) ||
          (a.responsibility_id && respPorId.get(a.responsibility_id)) ||
          a.expand?.wish_id?.title ||
          'Avanço livre',
        to: `/mapa/avanco/${encodeURIComponent(a.id)}`,
      })),
    rastro: avancos
      .filter((a) => a.status === 'feita' && Boolean(a.trail))
      .map((a) => ({
        id: `rastro-${a.id}`,
        titulo: a.trail as string,
        fio: `Ficou de ${a.title}`,
        to: `/mapa/avanco/${encodeURIComponent(a.id)}`,
      })),
    capturas: capturas.map((c) => ({ id: c.id, titulo: c.texto, fio: 'Para decidir', to: '/caixa' })),
  }
}

const NOMES: [keyof Grupos, string][] = [
  ['avancos', 'Avanços'],
  ['rastro', 'Rastro'],
  ['resultados', 'Resultados'],
  ['estrategias', 'Estratégias'],
  ['vontades', 'Vontades'],
  ['responsabilidades', 'Responsabilidades'],
  ['capturas', 'Caixa'],
]

const NO_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
const ATALHO = NO_MAC ? '⌘K' : 'Ctrl K'
const TECLA = 'inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-sm border border-input px-[5px] font-mono text-[11px] font-medium leading-none'

/** O nome do agente ligado à conta, ou '' quando não há nenhum. */
function useNomeDoAgente(): string {
  const [nome, setNome] = useState('')
  const carregar = useCallback(async () => {
    try {
      const r = await pb
        .collection('agents')
        .getList<{ name: string }>(1, 1, { filter: "status = 'ativo'", sort: '-created' })
      setNome(r.items[0]?.name?.trim() || '')
    } catch {
      setNome('')
    }
  }, [])
  useEffect(() => {
    void carregar()
  }, [carregar])
  usePegadaMudou(carregar)
  return nome
}

function convite(agente: string): string {
  return agente ? `Capture, busque ou deixe um pedido ao ${agente}` : 'Capture ou busque em tudo'
}

/** A barra no topo das telas largas (com texto) e a lupa no celular: as duas abrem a Barra de comando. */
export function BarraNoTopo({ larga }: { larga?: boolean }) {
  const agente = useNomeDoAgente()
  if (!larga)
    return (
      <button
        type="button"
        onClick={abrirBusca}
        aria-label="Buscar ou capturar"
        className="flex min-h-11 w-11 items-center justify-center rounded-md border border-input text-muted-foreground transition-colors duration-200 hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Search className="h-5 w-5 shrink-0" aria-hidden="true" />
      </button>
    )
  return (
    <button
      type="button"
      onClick={abrirBusca}
      aria-label="Buscar ou capturar"
      data-barra-de-comando
      className="flex h-[52px] min-w-0 max-w-[560px] flex-1 items-center gap-3 rounded-2xl border border-input bg-card pl-4 pr-3 text-left text-[15px] text-muted-foreground transition-colors duration-200 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <PegadaSimbolo className="h-5 w-5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{convite(agente)}</span>
      <kbd className={TECLA}>{ATALHO}</kbd>
    </button>
  )
}

export function BuscaGlobal() {
  const navigate = useNavigate()
  const agente = useNomeDoAgente()
  const [aberta, setAberta] = useState(false)
  const [texto, setTexto] = useState('')
  const [grupos, setGrupos] = useState<Grupos>(VAZIO)
  const [carregando, setCarregando] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const travado = useRef(false)

  useEffect(() => {
    const abrir = () => setAberta(true)
    const tecla = (e: KeyboardEvent) => {
      const atalho = (e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey)
      const barra = e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey
      if (!atalho && !barra) return
      if (barra && (digitandoEmCampo(e.target) || document.querySelector('[role="dialog"]'))) return
      e.preventDefault()
      setAberta(true)
    }
    window.addEventListener(EVENTO, abrir)
    window.addEventListener('keydown', tecla)
    return () => {
      window.removeEventListener(EVENTO, abrir)
      window.removeEventListener('keydown', tecla)
    }
  }, [])

  // Lê tudo a cada abertura: a busca nunca mostra um retrato velho.
  useEffect(() => {
    if (!aberta) {
      setTexto('')
      return
    }
    let vivo = true
    setCarregando(true)
    void carregarTudo().then((g) => {
      if (!vivo) return
      setGrupos(g)
      setCarregando(false)
    })
    return () => {
      vivo = false
    }
  }, [aberta])

  const ir = useCallback(
    (to: string) => {
      setAberta(false)
      navigate(to)
    },
    [navigate],
  )

  // O que foi escrito vira captura na Caixa.
  const capturar = useCallback(async () => {
    const valor = texto.trim()
    if (!valor || travado.current) return
    travado.current = true
    setSalvando(true)
    try {
      await captureService.create(valor)
      setAberta(false)
      toast.success('Capturado', {
        description: agente ? `Está na Caixa. ${agente} encontra lá.` : 'Está na Caixa.',
        action: { label: 'Ver', onClick: () => navigate('/caixa') },
      })
      notificarMudanca()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível capturar.')
    } finally {
      travado.current = false
      setSalvando(false)
    }
  }, [texto, agente, navigate])

  const total = NOMES.reduce((n, [k]) => n + grupos[k].length, 0)
  const escrito = texto.trim()

  return (
    <Dialog open={aberta} onOpenChange={setAberta}>
      <DialogContent
        className="top-[12dvh] max-w-[600px] translate-y-0 gap-0 overflow-hidden border-input p-0 data-[state=closed]:slide-out-to-top-[2%] data-[state=open]:slide-in-from-top-[2%] [&>button]:hidden"
        data-comando
      >
        <DialogTitle className="sr-only">Barra de comando</DialogTitle>
        <DialogDescription className="sr-only">
          Escreva para capturar na Caixa ou para procurar avanços, resultados, estratégias, vontades,
          responsabilidades e capturas.
        </DialogDescription>
        <Command
          className="rounded-none bg-card"
          onKeyDown={(e) => {
            // ⌘Enter ou Ctrl+Enter captura sempre, mesmo com um item escolhido na lista.
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              e.stopPropagation()
              void capturar()
            }
          }}
        >
          <div className="flex h-[56px] shrink-0 items-center gap-3 border-b border-border pl-4 pr-2.5">
            <PegadaSimbolo className="h-5 w-5 shrink-0" />
            <Cmdk.Input
              value={texto}
              onValueChange={setTexto}
              placeholder={convite(agente)}
              aria-label="Buscar ou capturar"
              className="h-full min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground"
            />
            <kbd className={cn(TECLA, 'hidden text-muted-foreground sm:inline-flex')}>esc</kbd>
            <button
              type="button"
              onClick={() => void capturar()}
              disabled={!escrito || salvando}
              aria-label="Guardar na Caixa"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-foreground text-background transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:bg-transparent disabled:text-tinta-3 disabled:ring-1 disabled:ring-inset disabled:ring-border"
            >
              <ArrowUp className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
          <CommandList className="max-h-[56dvh]">
            {carregando && total === 0 && !escrito && (
              <p className="px-4 py-6 text-center text-sm text-muted-foreground">Carregando…</p>
            )}
            {NOMES.map(([chave, nome]) =>
              grupos[chave].length === 0 ? null : (
                <CommandGroup key={chave} heading={nome}>
                  {grupos[chave].map((item) => (
                    <CommandItem
                      key={`${chave}-${item.id}`}
                      value={`${item.titulo} ${item.fio} ${chave}-${item.id}`}
                      onSelect={() => ir(item.to)}
                      className="min-h-11 cursor-pointer flex-col items-start gap-0.5 rounded-md px-2 py-2"
                    >
                      <span className="break-words text-base font-medium text-foreground">{item.titulo}</span>
                      <span className="text-[13px] text-muted-foreground">{item.fio}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ),
            )}
            {/* Sempre por último: com nada parecido na lista, Enter captura. */}
            {escrito && (
              <CommandGroup heading="Capturar" forceMount>
                <CommandItem
                  forceMount
                  value={`capturar-na-caixa ${escrito}`}
                  onSelect={() => void capturar()}
                  disabled={salvando}
                  className="min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 py-2"
                  data-capturar
                >
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-base font-medium text-foreground">
                      Guardar “{escrito.length > 80 ? `${escrito.slice(0, 80)}…` : escrito}” na Caixa
                    </span>
                    <span className="block text-[13px] text-muted-foreground">
                      {agente
                        ? `${agente} encontra lá na próxima conversa. Você também pode decidir o destino.`
                        : 'Você decide o destino depois.'}
                    </span>
                  </span>
                  <kbd className={cn(TECLA, 'hidden text-muted-foreground sm:inline-flex')}>
                    {NO_MAC ? '⌘↵' : 'Ctrl ↵'}
                  </kbd>
                </CommandItem>
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}

export default BuscaGlobal
