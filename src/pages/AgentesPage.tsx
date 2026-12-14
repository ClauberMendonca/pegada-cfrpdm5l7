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
import { criarAgente, mcpUrl, mudarEscoposDoAgente, op, revogarAgente } from '@/lib/pegada/api'

interface AgentRow {
  id: string
  name: string
  token_prefix: string
  scopes: string[]
  status: 'ativo' | 'revogado'
  last_used_at: string
}

type Qual = 'muse' | 'claude' | 'chatgpt' | 'outro'
type Poder = 'executa' | 'propoe' | 'consulta'

const QUAIS: { id: Qual; nome: string; linha: string }[] = [
  { id: 'muse', nome: 'Muse', linha: 'O agente da Meta, no app e no WhatsApp' },
  { id: 'claude', nome: 'Claude', linha: 'Conector personalizado' },
  { id: 'chatgpt', nome: 'ChatGPT', linha: 'Conector personalizado' },
  { id: 'outro', nome: 'Outro agente', linha: 'Qualquer um que fale MCP' },
]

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
  'Chame a ferramenta ver_manual do Pegada e leia tudo: o método, os conceitos, os roteiros, as situações e o app tela por tela. Guarde na sua memória e na habilidade Pegada, para não precisar reler a cada conversa. Depois me diga, em cinco linhas, como você vai me ajudar no dia a dia, e me pergunte em que horário quero receber o Hoje de manhã e fechar o dia à noite.'

/** A aula: uma mensagem que faz o agente aprender o método e o app de uma vez. */
function EnsinarOAgente() {
  return (
    <section
      aria-label="Ensinar o agente"
      data-ensinar
      className="space-y-3 rounded-[20px] border border-border bg-card p-5"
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

/** O que os agentes anotaram na conversa para melhorar o app e o método. */
function Insights() {
  const [lista, setLista] = useState<Insight[] | null>(null)
  const [todos, setTodos] = useState(false)

  const carregar = useCallback(async () => {
    const r = await op<{ insights: Insight[] }>('listar_insights', { limite: 100 })
    setLista(r.resultado?.insights || [])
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

  if (!lista) return null
  const visiveis = todos ? lista : lista.slice(0, 5)

  return (
    <section
      aria-label="Insights de melhoria"
      data-insights
      className="space-y-3 rounded-[20px] border border-border bg-card p-5"
    >
      <h2 className="text-[17px] font-semibold text-foreground">O que o agente anotou para melhorar o Pegada</h2>
      <p className="text-sm text-muted-foreground">
        Enquanto conversa com você, o agente anota onde algo travou, o que não ficou claro e o que o app ainda não
        faz. Essas notas servem para melhorar o app e o método. Descarte o que não quiser guardar.
      </p>
      {lista.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nada anotado ainda.</p>
      ) : (
        <ul className="space-y-2">
          {visiveis.map((i) => (
            <li
              key={i.id}
              data-insight
              className="flex items-start justify-between gap-3 rounded-2xl border border-border bg-background p-3"
            >
              <div className="min-w-0 space-y-1">
                <p className="text-[13px] text-muted-foreground">
                  {TIPO_DO_INSIGHT[i.tipo] || i.tipo} · {AREA_DO_INSIGHT[i.area] || i.area}
                  {i.contexto ? ` · ${i.contexto}` : ''} · {quando(i.quando)}
                </p>
                <p className="break-words text-sm text-foreground">{i.texto}</p>
                {i.fala_da_pessoa && (
                  <p className="break-words text-sm italic text-muted-foreground">"{i.fala_da_pessoa}"</p>
                )}
              </div>
              <Button variant="ghost" className="min-h-11 shrink-0" onClick={() => descartar(i.id)}>
                Descartar
              </Button>
            </li>
          ))}
        </ul>
      )}
      {lista.length > 5 && (
        <Button variant="ghost" className="min-h-11" onClick={() => setTodos((v) => !v)}>
          {todos ? 'Ver menos' : `Ver todos (${lista.length})`}
        </Button>
      )}
    </section>
  )
}

/** O passo a passo depois de criar: o token aparece uma vez só. */
function ComoLigar({ qual, token, onFechar }: { qual: Qual; token: string; onFechar: () => void }) {
  const url = mcpUrl()
  const urlComChave = `${url}/${token}`
  const pedido = `Crie um conector personalizado chamado Pegada. É um servidor MCP por HTTP (Streamable HTTP) neste endereço: ${url} . A autenticação é um token Bearer no cabeçalho Authorization. Peça o token pelo campo seguro de credenciais, não pela conversa. Depois liste as ferramentas, chame ver_manual, guarde o que ele traz na sua memória e salve como habilidade.`

  return (
    <section
      aria-label="Como ligar"
      data-como-ligar
      className="space-y-4 rounded-[20px] border border-primary/40 bg-accent p-5"
    >
      <h2 className="text-[17px] font-semibold text-foreground">Falta ligar do lado do agente</h2>
      <p className="text-sm text-foreground">
        A chave abaixo aparece só agora. Quem tem a chave age no seu Pegada: trate como uma senha.
      </p>

      {qual === 'muse' && (
        <ol className="list-decimal space-y-4 pl-5 text-sm text-foreground">
          <li className="space-y-2">
            <p>Abra o Muse, no app ou em muse.ai, e envie esta mensagem:</p>
            <Bloco>{pedido}</Bloco>
            <Copiar texto={pedido} rotulo="Copiar a mensagem" />
          </li>
          <li className="space-y-2">
            <p>Quando o Muse abrir o campo seguro de credenciais, cole a chave ali. Não cole na conversa.</p>
            <Bloco>{token}</Bloco>
            <Copiar texto={token} rotulo="Copiar a chave" />
          </li>
          <li>
            Nas configurações do Muse, em Conectores, deixe o Pegada em "pedir aprovação" enquanto você pega
            confiança.
          </li>
          <li>Teste pelo WhatsApp ou pelo app: "o que eu tenho para hoje no Pegada?"</li>
        </ol>
      )}

      {(qual === 'claude' || qual === 'chatgpt') && (
        <ol className="list-decimal space-y-4 pl-5 text-sm text-foreground">
          <li>
            No {qual === 'claude' ? 'Claude' : 'ChatGPT'}, abra as configurações de conectores e adicione um conector
            personalizado (MCP).
          </li>
          <li className="space-y-2">
            <p>Cole este endereço. Ele já leva a chave, então não compartilhe:</p>
            <Bloco>{urlComChave}</Bloco>
            <Copiar texto={urlComChave} rotulo="Copiar o endereço" />
          </li>
          <li>Teste: "o que eu tenho para hoje no Pegada?"</li>
        </ol>
      )}

      {qual === 'outro' && (
        <div className="space-y-3 text-sm text-foreground">
          <p>Servidor MCP por HTTP (Streamable HTTP):</p>
          <Bloco>{url}</Bloco>
          <p>Cabeçalho de autenticação:</p>
          <Bloco>{`Authorization: Bearer ${token}`}</Bloco>
          <div className="flex flex-wrap gap-2">
            <Copiar texto={url} rotulo="Copiar o endereço" />
            <Copiar texto={token} rotulo="Copiar a chave" />
          </div>
          <p className="text-muted-foreground">
            Se o agente só aceita um endereço, use {url}/{'{chave}'}.
          </p>
        </div>
      )}

      <Button variant="ghost" className="min-h-11" onClick={onFechar}>
        Já liguei
      </Button>
    </section>
  )
}

export default function AgentesPage() {
  useTituloDaAba('Agentes de IA')
  const [agentes, setAgentes] = useState<AgentRow[] | null>(null)
  const [qual, setQual] = useState<Qual>('muse')
  const [poder, setPoder] = useState<Poder>('executa')
  const [nome, setNome] = useState('')
  const [novo, setNovo] = useState<{ qual: Qual; token: string } | null>(null)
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
      const padrao = QUAIS.find((q) => q.id === qual)!.nome
      const escopos = PODERES.find((p) => p.id === poder)!.escopos
      const r = await criarAgente(nome.trim() || (qual === 'outro' ? 'Meu agente' : padrao), escopos)
      setNovo({ qual, token: r.token })
      setNome('')
    })

  const ativos = (agentes || []).filter((a) => a.status === 'ativo')
  const escolha =
    'flex min-h-11 w-full flex-col items-start rounded-2xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
  const marcada = 'border-primary bg-accent'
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

      {novo && <ComoLigar qual={novo.qual} token={novo.token} onFechar={() => setNovo(null)} />}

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

      <section aria-label="Ligar um agente" className="space-y-4 rounded-[20px] border border-border bg-card p-5">
        <h2 className="text-[17px] font-semibold text-foreground">
          {ativos.length ? 'Ligar outro agente' : 'Ligue o seu agente'}
        </h2>
        {ativos.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Exemplo: você manda um áudio no WhatsApp, "preciso fechar a proposta até sexta", e o avanço aparece aqui,
            já ligado ao resultado certo.
          </p>
        )}

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-foreground">Qual agente?</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {QUAIS.map((q) => (
              <button
                key={q.id}
                type="button"
                aria-pressed={qual === q.id}
                className={`${escolha} ${qual === q.id ? marcada : solta}`}
                onClick={() => setQual(q.id)}
              >
                <span className="text-base font-medium text-foreground">{q.nome}</span>
                <span className="text-[13px] text-muted-foreground">{q.linha}</span>
              </button>
            ))}
          </div>
        </fieldset>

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

        {qual === 'outro' && (
          <Input
            aria-label="Nome do agente"
            value={nome}
            placeholder="Nome do agente"
            maxLength={120}
            onChange={(e) => setNome(e.target.value)}
          />
        )}

        <Button className="min-h-11" disabled={ocupado} onClick={ligar}>
          Ligar {qual === 'outro' ? 'o agente' : `o ${QUAIS.find((q) => q.id === qual)!.nome}`}
        </Button>
      </section>
    </div>
  )
}
