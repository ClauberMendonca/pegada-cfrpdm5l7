// PEGADA — Agentes de IA (/agentes). A pessoa conversa com o agente dela e ele
// opera o método pelo conector aberto (MCP); o app é o painel. Aqui ela liga um
// agente, escolhe o que ele pode fazer, e desliga quando quiser.
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Copy, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import pb from '@/lib/pocketbase/client'
import { useTituloDaAba } from '@/components/Ficha'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { criarAgente, mcpUrl, mudarEscoposDoAgente, op, revogarAgente } from '@/lib/pegada/api'

interface AgentRow {
  id: string
  name: string
  token_prefix: string
  scopes: string[]
  status: 'ativo' | 'revogado'
  last_used_at: string
}

type Poder = 'executa' | 'propoe' | 'consulta'

const AGENTE = 'Claude Duet'

const PODERES: { id: Poder; nome: string; linha: string; escopos: string[] }[] = [
  {
    id: 'executa',
    nome: 'Executa por mim',
    linha:
      'Registra, conclui, cria e ajusta tudo na conversa. Para excluir ou compartilhar, pergunta antes. Excluir de vez continua só seu.',
    escopos: ['ler', 'capturar', 'avancos', 'escolher', 'excluir', 'compartilhar', 'confirmar', 'desfazer'],
  },
  {
    id: 'propoe',
    nome: 'Só propõe',
    linha: 'Cuida das capturas e dos avanços. As escolhas do método esperam você na Caixa.',
    escopos: ['ler', 'capturar', 'avancos', 'propor'],
  },
  {
    id: 'consulta',
    nome: 'Só consulta',
    linha: 'Lê o Hoje, o Mapa e o resumo da semana. Não muda nada.',
    escopos: ['ler'],
  },
]

const poderDe = (escopos: string[]): string => {
  const tem = (x: string) => escopos.includes(x)
  if (tem('escolher') && tem('excluir')) return 'Executa por mim'
  if (tem('avancos') || tem('capturar') || tem('propor')) return tem('escolher') ? 'Executa as escolhas' : 'Só propõe'
  return 'Só consulta'
}

const quando = (iso: string) => {
  const d = new Date(iso.replace(' ', 'T'))
  return isNaN(d.getTime()) ? iso : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
}

function Copiar({ texto, rotulo }: { texto: string; rotulo: string }) {
  const [feito, setFeito] = useState(false)
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(texto)
      setFeito(true)
      setTimeout(() => setFeito(false), 2000)
    } catch {
      toast.error('Não consegui copiar. Selecione o texto e copie à mão.')
    }
  }
  return (
    <Button type="button" variant="outline" className="min-h-11 gap-2" onClick={copiar}>
      {feito ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
      {feito ? 'Copiado' : rotulo}
    </Button>
  )
}

function Bloco({ children }: { children: string }) {
  return (
    <code className="block select-all whitespace-pre-wrap break-all rounded-xl bg-muted p-3 text-[13px] text-foreground">
      {children}
    </code>
  )
}

const AULA =
  'Chame a ferramenta ver_manual do Pegada e leia tudo: o método, os conceitos, os roteiros, as situações e o app tela por tela. Guarde na sua memória, para não precisar reler a cada conversa. Depois me diga, em cinco linhas, como você vai me ajudar no dia a dia, e me pergunte em que horário quero receber o Hoje de manhã e fechar o dia à noite.'

/** A aula: uma mensagem que faz o agente aprender o método e o app de uma vez. */
function EnsinarOAgente() {
  return (
    <section
      aria-label="Ensinar o agente"
      data-ensinar
      className="space-y-3 rounded-2xl border border-border bg-card p-5"
    >
      <h2 className="text-[17px] font-semibold text-foreground">Ensine o Pegada ao seu agente</h2>
      <p className="text-sm text-muted-foreground">
        Envie esta mensagem uma vez. Ele lê o manual do método e do app, guarda, e passa a conduzir o seu dia do
        jeito do Pegada. Vale reenviar quando o app ganhar novidades.
      </p>
      <Bloco>{AULA}</Bloco>
      <Copiar texto={AULA} rotulo="Copiar a mensagem" />
    </section>
  )
}

interface Insight {
  id: string
  tipo: string
  area: string
  texto: string
  fala_da_pessoa: string | null
  contexto: string | null
  agente: string | null
  quando: string
  resolvido_com: string | null
  resolvido_em: string | null
  resolvido_por: string | null
}

const TIPO_DO_INSIGHT: Record<string, string> = {
  travou: 'Travou',
  metodo_confuso: 'Método pouco claro',
  app_nao_faz: 'O app não faz',
  erro: 'Erro ou resposta confusa',
  sugestao: 'Sugestão',
  funcionou: 'Funcionou bem',
}

const AREA_DO_INSIGHT: Record<string, string> = { app: 'App', metodo: 'Método', agente: 'Agente' }

function LinhaDoInsight({ i }: { i: Insight }) {
  return (
    <>
      <p className="text-[13px] text-muted-foreground">
        {TIPO_DO_INSIGHT[i.tipo] || i.tipo} · {AREA_DO_INSIGHT[i.area] || i.area}
        {i.contexto ? ` · ${i.contexto}` : ''} · {quando(i.quando)}
      </p>
      <p className="break-words text-sm text-foreground">{i.texto}</p>
      {i.fala_da_pessoa && <p className="break-words text-sm italic text-muted-foreground">"{i.fala_da_pessoa}"</p>}
    </>
  )
}

/** O que os agentes anotaram na conversa para melhorar o app e o método, e o que resolveu cada nota. */
function Insights() {
  const [lista, setLista] = useState<Insight[] | null>(null)
  const [resolvidos, setResolvidos] = useState<Insight[]>([])
  const [todos, setTodos] = useState(false)
  const [verResolvidos, setVerResolvidos] = useState(false)
  // o insight que a pessoa está marcando como resolvido, e o que ela escreveu
  const [resolvendo, setResolvendo] = useState<string | null>(null)
  const [resposta, setResposta] = useState('')

  const carregar = useCallback(async () => {
    const [abertos, fechados] = await Promise.all([
      op<{ insights: Insight[] }>('listar_insights', { limite: 100 }),
      op<{ insights: Insight[] }>('listar_insights', { situacao: 'resolvidos', limite: 100 }),
    ])
    setLista(abertos.resultado?.insights || [])
    setResolvidos(fechados.resultado?.insights || [])
  }, [])

  useEffect(() => {
    carregar().catch(() => setLista([]))
  }, [carregar])

  const descartar = async (id: string) => {
    try {
      await op('descartar_insight', { insight_id: id })
      setLista((l) => (l || []).filter((x) => x.id !== id))
      toast('Insight descartado', {
        action: {
          label: 'Desfazer',
          onClick: () => {
            op('descartar_insight', { insight_id: id, restaurar: true })
              .then(carregar)
              .catch((e: Error) => toast.error(e.message))
          },
        },
      })
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  const resolver = async (id: string) => {
    try {
      await op('resolver_insight', { insight_id: id, o_que_resolveu: resposta })
      setResolvendo(null)
      setResposta('')
      await carregar()
      toast('Insight resolvido', {
        action: {
          label: 'Desfazer',
          onClick: () => reabrir(id),
        },
      })
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  const reabrir = (id: string) => {
    op('resolver_insight', { insight_id: id, reabrir: true })
      .then(carregar)
      .catch((e: Error) => toast.error(e.message))
  }

  if (!lista) return null
  const visiveis = todos ? lista : lista.slice(0, 5)

  return (
    <section
      aria-label="Insights de melhoria"
      data-insights
      className="space-y-3 rounded-2xl border border-border bg-card p-5"
    >
      <h2 className="text-[17px] font-semibold text-foreground">O que o agente anotou para melhorar o Pegada</h2>
      <p className="text-sm text-muted-foreground">
        Enquanto conversa com você, o agente anota onde algo travou, o que não ficou claro e o que o app ainda não
        faz. Essas notas servem para melhorar o app e o método. Quando uma melhoria resolve uma nota, ela guarda o
        que a resolveu. Descarte o que não quiser guardar.
      </p>
      {lista.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {resolvidos.length ? 'Nada em aberto.' : 'Nada anotado ainda.'}
        </p>
      ) : (
        <ul className="space-y-2">
          {visiveis.map((i) => (
            <li key={i.id} data-insight className="space-y-2 rounded-2xl border border-border bg-background p-3">
              <div className="min-w-0 space-y-1">
                <LinhaDoInsight i={i} />
              </div>
              {resolvendo === i.id ? (
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    e.preventDefault()
                    resolver(i.id)
                  }}
                >
                  <Label htmlFor={`resolveu-${i.id}`}>O que resolveu?</Label>
                  <Input
                    id={`resolveu-${i.id}`}
                    autoFocus
                    maxLength={500}
                    value={resposta}
                    onChange={(e) => setResposta(e.target.value)}
                    placeholder="A melhoria que entrou, em uma frase"
                  />
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" className="min-h-11" disabled={!resposta.trim()}>
                      Marcar como resolvido
                    </Button>
                    <Button type="button" variant="ghost" className="min-h-11" onClick={() => setResolvendo(null)}>
                      Cancelar
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="flex flex-wrap gap-1">
                  <Button
                    variant="ghost"
                    className="min-h-11"
                    onClick={() => {
                      setResolvendo(i.id)
                      setResposta('')
                    }}
                  >
                    Resolvido
                  </Button>
                  <Button variant="ghost" className="min-h-11" onClick={() => descartar(i.id)}>
                    Descartar
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {lista.length > 5 && (
        <Button variant="ghost" className="min-h-11" onClick={() => setTodos((v) => !v)}>
          {todos ? 'Ver menos' : `Ver todos (${lista.length})`}
        </Button>
      )}
      {resolvidos.length > 0 && (
        <div className="space-y-2 border-t border-border pt-3">
          <Button
            variant="ghost"
            className="min-h-11"
            aria-expanded={verResolvidos}
            onClick={() => setVerResolvidos((v) => !v)}
          >
            {verResolvidos ? 'Esconder os resolvidos' : `Ver os resolvidos (${resolvidos.length})`}
          </Button>
          {verResolvidos && (
            <ul className="space-y-2">
              {resolvidos.map((i) => (
                <li
                  key={i.id}
                  data-insight-resolvido
                  className="space-y-2 rounded-2xl border border-border bg-background p-3"
                >
                  <div className="min-w-0 space-y-1">
                    <LinhaDoInsight i={i} />
                  </div>
                  <p className="flex items-start gap-2 break-words text-sm text-foreground">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-faisca-tinta" aria-hidden />
                    <span>
                      <span className="font-medium">O que resolveu:</span> {i.resolvido_com}
                      <span className="block text-[13px] text-muted-foreground">
                        {i.resolvido_por || 'Você'}
                        {i.resolvido_em ? ` · ${quando(i.resolvido_em)}` : ''}
                      </span>
                    </span>
                  </p>
                  <Button variant="ghost" className="min-h-11" onClick={() => reabrir(i.id)}>
                    Reabrir
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}

interface Atrito {
  tipo: string
  area: string
  frase: string
  quantos: number
  de: string
  ate: string
}

const AREA_DO_ATRITO: Record<string, string> = { app: 'Pede melhoria no app', agente: 'Pede ajuste no agente' }

/** O que o Pegada tira sozinho do Histórico: onde o uso emperrou nos últimos 7 dias. */
function Atritos() {
  const [sinais, setSinais] = useState<Atrito[] | null>(null)

  useEffect(() => {
    op<{ sinais: Atrito[] }>('ver_atritos', {})
      .then((r) => setSinais(r.resultado?.sinais || []))
      .catch(() => setSinais([]))
  }, [])

  if (!sinais) return null

  return (
    <section
      aria-label="Onde o uso emperrou"
      data-atritos
      className="space-y-3 rounded-2xl border border-border bg-card p-5"
    >
      <h2 className="text-[17px] font-semibold text-foreground">Onde o uso emperrou nos últimos 7 dias</h2>
      <p className="text-sm text-muted-foreground">
        O Pegada tira estes sinais sozinho do Histórico: o mesmo gesto repetido um a um, o que foi corrigido logo
        depois de criado, o que foi desfeito e as ligações que você trocou. Eles entram na análise semanal de
        melhorias, junto com as notas do agente. Falam do app, não de você.
      </p>
      {sinais.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhum sinal nestes dias.</p>
      ) : (
        <ul className="space-y-2">
          {sinais.slice(0, 8).map((s, n) => (
            <li key={n} data-atrito className="space-y-1 rounded-2xl border border-border bg-background p-3">
              <p className="break-words text-sm text-foreground">{s.frase}.</p>
              <p className="text-[13px] text-muted-foreground">
                {AREA_DO_ATRITO[s.area] || s.area} · {quando(s.ate)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** O passo a passo depois de criar: o token aparece uma vez só. */
function ComoLigar({ token, onFechar }: { token: string; onFechar: () => void }) {
  const url = mcpUrl()
  return (
    <section
      aria-label="Como ligar"
      data-como-ligar
      className="space-y-4 rounded-2xl border border-faisca-tinta/40 bg-accent p-5"
    >
      <h2 className="text-[17px] font-semibold text-foreground">Falta ligar do lado do agente</h2>
      <p className="text-sm text-foreground">
        A chave abaixo aparece só agora. Quem tem a chave age no seu Pegada: trate como uma senha.
      </p>

      <ol className="list-decimal space-y-4 pl-5 text-sm text-foreground">
        <li>
          Na sua conta Claude, abra Conectores (claude.ai/customize/connectors), toque em "Adicionar" e depois em
          "Adicionar conector personalizado". O Duet usa os conectores da conta: se o Pegada já está lá, desligue
          o antigo antes, para não ficar com dois.
        </li>
        <li className="space-y-2">
          <p>Cole este endereço e continue:</p>
          <Bloco>{url}</Bloco>
          <Copiar texto={url} rotulo="Copiar o endereço" />
        </li>
        <li className="space-y-2">
          <p>
            Em "Método de login", escolha "Chave de API", cole a chave abaixo e envie como "Authorization: Bearer".
            Não cole a chave na conversa.
          </p>
          <Bloco>{token}</Bloco>
          <Copiar texto={token} rotulo="Copiar a chave" />
        </li>
        <li>
          Enquanto você pega confiança, deixe o Claude pedir aprovação a cada ação. "Permitir sempre" fica para
          depois.
        </li>
        <li>Abra o Duet e teste: "o que eu tenho para hoje no Pegada?"</li>
      </ol>

      <Button variant="ghost" className="min-h-11" onClick={onFechar}>
        Já liguei
      </Button>
    </section>
  )
}

export default function AgentesPage() {
  useTituloDaAba('Agentes de IA')
  const [agentes, setAgentes] = useState<AgentRow[] | null>(null)
  const [poder, setPoder] = useState<Poder>('executa')
  const [novo, setNovo] = useState<{ token: string } | null>(null)
  const [ocupado, setOcupado] = useState(false)

  const carregar = useCallback(async () => {
    setAgentes(await pb.collection('agents').getFullList<AgentRow>({ sort: '-created' }))
  }, [])

  useEffect(() => {
    carregar().catch((e: Error) => {
      setAgentes([])
      toast.error(e.message)
    })
  }, [carregar])

  const agir = async (fn: () => Promise<unknown>, ok?: string) => {
    setOcupado(true)
    try {
      await fn()
      if (ok) toast.success(ok)
      await carregar()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setOcupado(false)
    }
  }

  const ligar = () =>
    agir(async () => {
      const escopos = PODERES.find((p) => p.id === poder)!.escopos
      const r = await criarAgente(AGENTE, escopos)
      setNovo({ token: r.token })
    })

  const ativos = (agentes || []).filter((a) => a.status === 'ativo')
  const escolha =
    'flex min-h-11 w-full flex-col items-start rounded-2xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
  const marcada = 'border-faisca-tinta bg-accent'
  const solta = 'border-border bg-card hover:bg-muted'

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6" data-agentes>
      <header>
        <h1 className="text-[28px] font-semibold leading-tight tracking-tight text-foreground">Agentes de IA</h1>
        <p className="mt-1 text-[15px] text-muted-foreground">
          Você conversa com o seu agente e ele registra, conclui e organiza por você. O app é o painel: tudo o que
          ele faz aparece no{' '}
          <Link to="/historico" className="font-medium underline underline-offset-4">
            Histórico
          </Link>{' '}
          e pode ser desfeito.
        </p>
      </header>

      {novo && <ComoLigar token={novo.token} onFechar={() => setNovo(null)} />}

      {agentes === null ? (
        <div className="flex justify-center py-12 text-muted-foreground">
          <Loader2 className="h-6 w-6 animate-spin" aria-label="Carregando os agentes" />
        </div>
      ) : (
        ativos.length > 0 && (
          <section aria-label="Agentes ligados" className="space-y-3">
            <h2 className="text-[17px] font-semibold text-foreground">Ligados</h2>
            <ul className="space-y-2">
              {ativos.map((a) => (
                <li
                  key={a.id}
                  data-agente
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card p-3"
                >
                  <div className="min-w-0">
                    <p className="break-words text-base font-medium text-foreground">{a.name}</p>
                    <p className="text-[13px] text-muted-foreground">
                      {poderDe(a.scopes || [])}
                      {a.last_used_at ? ` · usado em ${quando(a.last_used_at)}` : ' · ainda não usado'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label={`O que ${a.name} pode fazer`}
                      className="min-h-11 rounded-xl border border-border bg-background px-3 text-sm text-foreground"
                      disabled={ocupado}
                      value={PODERES.find((p) => p.nome === poderDe(a.scopes || []))?.id || ''}
                      onChange={(e) => {
                        const p = PODERES.find((x) => x.id === e.target.value)
                        if (p) agir(() => mudarEscoposDoAgente(a.id, p.escopos), `${a.name}: ${p.nome.toLowerCase()}`)
                      }}
                    >
                      <option value="" disabled>
                        Sob medida
                      </option>
                      {PODERES.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.nome}
                        </option>
                      ))}
                    </select>
                    <Button
                      variant="ghost"
                      className="min-h-11"
                      disabled={ocupado}
                      onClick={() => agir(() => revogarAgente(a.id), `${a.name} foi desligado`)}
                    >
                      Desligar
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )
      )}

      {ativos.length > 0 && <EnsinarOAgente />}

      {ativos.length > 0 && <Insights />}

      {ativos.length > 0 && <Atritos />}

      <section aria-label="Ligar um agente" className="space-y-4 rounded-2xl border border-border bg-card p-5">
        <h2 className="text-[17px] font-semibold text-foreground">
          {ativos.length ? `Ligar o ${AGENTE} de novo` : `Ligue o ${AGENTE}`}
        </h2>
        {ativos.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Exemplo: você diz ao seu agente "preciso fechar a proposta até sexta" e o avanço aparece aqui,
            já ligado ao resultado certo.
          </p>
        )}

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-foreground">O que ele pode fazer?</legend>
          <div className="grid gap-2">
            {PODERES.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={poder === p.id}
                className={`${escolha} ${poder === p.id ? marcada : solta}`}
                onClick={() => setPoder(p.id)}
              >
                <span className="text-base font-medium text-foreground">{p.nome}</span>
                <span className="text-[13px] text-muted-foreground">{p.linha}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <Button className="min-h-11" disabled={ocupado} onClick={ligar}>
          Ligar o {AGENTE}
        </Button>
      </section>
    </div>
  )
}
