// PEGADA — Painel de execução, no topo da Revisão.
//
// O agente é onde a pessoa age; aqui é onde ela vê. Tudo é contado pelo
// servidor (operação ver_execucao) a partir do que já se registra ao concluir:
// nada aqui é digitado. Sem porcentagem de conclusão de Resultado: mostra-se o
// ritmo contra o prazo, que é o que se sabe de verdade.
import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { op } from '@/lib/pegada/api'
import { usePegadaMudou } from '@/lib/pegada/useMudou'
import { fichaDaResponsabilidade, fichaDaVontade, fichaDoAvanco, fichaDoResultado } from '@/lib/pegada/enderecos'
import { cn } from '@/lib/utils'

type Distancia = 'mais_perto' | 'igual' | 'mais_longe'
type Estado = 'no_ritmo' | 'parado' | 'sem_inicio' | 'sem_avanco' | 'passou_do_prazo'

interface ResultadoNaLinha {
  id: string
  numero: number | null
  titulo: string
  inicio: string
  prazo: string
  dias_para_o_prazo: number | null
  avancos_feitos: number
  avancos_abertos: number
  feitos: { dia: string; por: string }[]
  abertos_com_data: { dia: string; vencido: boolean }[]
  dias_parado: number | null
  distancia?: { esta_semana: Distancia | null; semanas: (Distancia | '')[] }
  estado: Estado
}

interface ResumoDeResultado {
  id: string
  numero: number | null
  titulo: string
  prazo: string
  dias: number | null
  sem_avanco_definido?: boolean
}

export interface Execucao {
  periodo_dias: number
  hoje: string
  entregue: {
    avancos: number
    em_resultado: number
    por_quem: { pessoa: number; juntos: number; agente: number; sem_registro: number }
    resultados_alcancados: {
      id: string
      numero: number | null
      titulo: string
      prazo: string
      alcancado_em: string
      folga_dias: number | null
    }[]
    resultados_ativos: number
  }
  no_combinado: {
    com_data: number
    antes: number
    no_dia: number
    depois: number
    sem_data: number
    remarcados: number
    percentual: number
  }
  com_porque: { construir: number; sustentar: number; livres: number; percentual: number }
  tempo: {
    total_minutos: number
    construir: number
    sustentar: number
    livres: number
    sem_tempo: number
    por_area?: { tipo: 'vontade' | 'responsabilidade' | 'livre'; id: string; titulo: string; minutos: number; avancos: number; sem_tempo: number }[]
  }
  leitura: string[]
  resultados: ResultadoNaLinha[]
  atencao: {
    principal?: { tipo: string; id: string; alvo: string; frase: string } | null
    prazo_sem_inicio: ResumoDeResultado[]
    passou_do_prazo: ResumoDeResultado[]
    passou_da_data: { total: number; avancos: { id: string; titulo: string; quando: string; dias: number }[] }
    cobrancas_vencidas: { id: string; titulo: string; aguardando: string; dias: number }[]
    esquecidos: {
      onde: { tipo: 'resultado' | 'responsabilidade' | 'vontade' | 'livre'; id: string; titulo: string }
      quantidade: number
      mais_velho_dias: number
    }[]
    capturas: { quantidade: number; mais_velha_dias: number }
    vontades_sem_resultado: { id: string; titulo: string }[]
  }
  responsabilidades: {
    id: string
    titulo: string
    semanas: number[]
    dias_desde_o_ultimo: number | null
    estado: 'em_dia' | 'esfriando' | 'sem_cuidado'
  }[]
  responsabilidades_em_dia: number
}

const PERIODOS = [
  { dias: 7, nome: 'Semana' },
  { dias: 30, nome: '30 dias' },
  { dias: 90, nome: 'Trimestre' },
  { dias: 365, nome: 'Ano' },
]

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

function emDias(dia: string): number {
  const [a, m, d] = dia.slice(0, 10).split('-').map(Number)
  return Math.round(Date.UTC(a, m - 1, d) / 86400000)
}
function diaCurto(dia: string): string {
  const [, m, d] = dia.split('-').map(Number)
  return `${d} ${MESES[m - 1]}`
}
const ha = (n: number) => (n === 0 ? 'hoje' : n === 1 ? 'ontem' : `há ${n} dias`)
const dias = (n: number) => (n === 1 ? '1 dia' : `${n} dias`)

function horas(min: number): string {
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m ? `${h} h ${m} min` : `${h} h`
}

const cartao = 'rounded-2xl border border-border bg-card p-[18px]'
const rotulo = 'font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground'

/** Barra dividida em partes, com legenda. Partes zeradas não aparecem. */
function Partes({ partes }: { partes: { nome: string; valor: number; cor: string }[] }) {
  const total = partes.reduce((s, p) => s + p.valor, 0)
  const vivas = partes.filter((p) => p.valor > 0)
  return (
    <>
      <div className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-[3px] bg-muted" aria-hidden="true">
        {vivas.map((p) => (
          <span key={p.nome} className={p.cor} style={{ width: `${(p.valor * 100) / total}%` }} />
        ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-3.5 gap-y-1 text-[12.5px] text-muted-foreground">
        {partes.map((p) => (
          <li key={p.nome} className="flex items-center gap-1.5">
            <span className={cn('h-2 w-2 rounded-[2px]', p.cor)} aria-hidden="true" />
            {p.nome} <b className="font-medium text-foreground">{p.valor}</b>
          </li>
        ))}
      </ul>
    </>
  )
}

function Manchete({
  nome,
  numero,
  unidade,
  linha,
  children,
}: {
  nome: string
  numero: string
  unidade?: string
  linha: string
  children?: React.ReactNode
}) {
  return (
    <section className={cartao} aria-label={nome}>
      <h4 className={rotulo}>{nome}</h4>
      <p className="mt-2 font-display text-[40px] font-semibold leading-none text-foreground">
        {numero}
        {unidade && <span className="ml-1.5 text-lg font-medium text-muted-foreground">{unidade}</span>}
      </p>
      <p className="mt-1.5 text-[13.5px] text-muted-foreground">{linha}</p>
      {children}
    </section>
  )
}

const ESTADO: Record<Estado, { texto: string; cor: string }> = {
  no_ritmo: { texto: 'no ritmo', cor: 'text-faisca-tinta' },
  parado: { texto: 'parado', cor: 'text-alerta' },
  sem_inicio: { texto: 'sem início', cor: 'text-alerta' },
  sem_avanco: { texto: 'sem avanço definido', cor: 'text-alerta' },
  passou_do_prazo: { texto: 'passou do prazo', cor: 'text-destructive' },
}

function detalheDoEstado(r: ResultadoNaLinha): string {
  if (r.estado === 'passou_do_prazo') return ha(-(r.dias_para_o_prazo ?? 0))
  if (r.estado === 'sem_inicio' || r.estado === 'sem_avanco')
    return r.dias_para_o_prazo === null ? 'sem prazo' : `faltam ${dias(r.dias_para_o_prazo)}`
  return r.dias_parado === null ? '' : `último ${ha(r.dias_parado)}`
}

/** Os Resultados ativos num calendário só: cada avanço feito deixa uma marca no dia. */
function LinhaDoTempo({ resultados, hoje }: { resultados: ResultadoNaLinha[]; hoje: string }) {
  const h = emDias(hoje)
  // A janela vai do começo mais antigo (até 90 dias atrás) ao prazo mais
  // distante (até 180 dias à frente). O que cai fora encosta na borda.
  let de = h - 14
  let ate = h + 30
  for (const r of resultados) {
    if (r.inicio) de = Math.min(de, emDias(r.inicio))
    if (r.prazo) ate = Math.max(ate, emDias(r.prazo))
  }
  de = Math.max(de, h - 90)
  ate = Math.min(ate, h + 180)
  const vao = ate - de
  const pos = (dia: string) => Math.max(0, Math.min(100, ((emDias(dia) - de) * 100) / vao))

  const meses: { nome: string; em: number }[] = []
  const cursor = new Date(de * 86400000)
  cursor.setUTCDate(1)
  cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  const passo = vao > 200 ? 2 : 1
  for (let i = 0; emDias(cursor.toISOString()) < ate; i++) {
    if (i % passo === 0)
      meses.push({ nome: MESES[cursor.getUTCMonth()], em: pos(cursor.toISOString().slice(0, 10)) })
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }
  const emHoje = pos(hoje)

  return (
    <section className={cartao} aria-label="Resultados ativos na linha do tempo" data-painel-linha>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h4 className="font-display text-[17px] font-semibold text-foreground">Resultados ativos, na linha do tempo</h4>
        <ul className="flex flex-wrap gap-x-3.5 text-[12px] text-muted-foreground">
          <li className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[2px] bg-faisca-tinta" aria-hidden="true" /> feito por você
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-[2px] bg-ion" aria-hidden="true" /> com o agente
          </li>
          <li>○ aberto com data</li>
          <li>▏prazo</li>
        </ul>
      </div>

      <div className="mt-3 hidden md:grid md:grid-cols-[minmax(0,34%)_1fr_9.5rem] md:gap-3" aria-hidden="true">
        <span />
        <div className="relative h-5 border-b border-border font-mono text-[11px] text-muted-foreground">
          {meses.map((m) => (
            <span key={m.nome + m.em} className="absolute bottom-1" style={{ left: `${m.em}%` }}>
              {m.nome}
            </span>
          ))}
          <span className="absolute -top-2 -translate-x-1/2 text-faisca-tinta" style={{ left: `${emHoje}%` }}>
            hoje
          </span>
        </div>
        <span />
      </div>

      <ul>
        {resultados.map((r) => {
          const fim = r.prazo ? pos(r.prazo) : 100
          const alemDaJanela = !!r.prazo && emDias(r.prazo) > ate
          const est = ESTADO[r.estado]
          const detalhe = detalheDoEstado(r)
          return (
            <li
              key={r.id}
              className="grid items-center gap-x-3 gap-y-1 border-b border-border py-2.5 last:border-b-0 md:grid-cols-[minmax(0,34%)_1fr_9.5rem] md:py-0"
            >
              <Link
                to={fichaDoResultado(r.id)}
                className="flex min-w-0 items-baseline gap-2 text-[14px] text-foreground underline-offset-4 hover:underline"
              >
                {r.numero ? (
                  <span className="shrink-0 rounded border border-border px-1.5 py-0.5 font-mono text-[11px] leading-none text-muted-foreground">
                    R{r.numero}
                  </span>
                ) : null}
                <span className="min-w-0 truncate">{r.titulo}</span>
              </Link>
              <div
                className="relative h-11"
                role="img"
                aria-label={`${r.avancos_feitos} ${r.avancos_feitos === 1 ? 'avanço feito' : 'avanços feitos'}, ${r.avancos_abertos} em aberto${r.prazo ? `, prazo ${diaCurto(r.prazo)}` : ', sem prazo'}`}
              >
                <span className="absolute left-0 top-[21px] h-0.5 bg-border" style={{ width: `${fim}%` }} />
                <span className="absolute inset-y-0 w-px bg-faisca-tinta/50" style={{ left: `${emHoje}%` }} />
                {r.abertos_com_data.map((a, i) => (
                  <span
                    key={`a${i}`}
                    className={cn(
                      'absolute top-[17px] -ml-[5px] h-2.5 w-2.5 rounded-full border-[1.5px] bg-card',
                      a.vencido ? 'border-destructive' : 'border-muted-foreground',
                    )}
                    style={{ left: `${pos(a.dia)}%` }}
                  />
                ))}
                {r.feitos.map((f, i) => (
                  <span
                    key={`f${i}`}
                    className={cn('absolute top-4 -ml-1.5 h-3 w-3', f.por === 'agente' || f.por === 'juntos' ? 'bg-ion' : 'bg-faisca-tinta')}
                    style={{
                      left: `${pos(f.dia)}%`,
                      clipPath: 'polygon(0 0,45% 0,100% 50%,45% 100%,0 100%,55% 50%)',
                    }}
                  />
                ))}
                {r.prazo && (
                  <>
                    <span className="absolute top-2.5 h-6 w-0.5 bg-foreground" style={{ left: `calc(${fim}% - 1px)` }} />
                    <span
                      className={cn(
                        'absolute top-0 whitespace-nowrap font-mono text-[10.5px] text-muted-foreground',
                        fim > 80 ? '-translate-x-full pr-1.5' : 'pl-1.5',
                      )}
                      style={{ left: `${fim}%` }}
                    >
                      {diaCurto(r.prazo)}
                      {alemDaJanela ? ' ›' : ''}
                    </span>
                  </>
                )}
              </div>
              <p className={cn('text-[12.5px] md:text-right', est.cor)}>
                {est.texto}
                {detalhe && (
                  <span className="text-muted-foreground md:block">
                    <span className="md:hidden"> · </span>
                    {detalhe}
                  </span>
                )}
              </p>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Item({ para, children, lado, cor }: { para?: string; children: React.ReactNode; lado: string; cor?: string }) {
  const dentro = <span className="min-w-0 text-[14px] text-foreground">{children}</span>
  return (
    <li className="flex min-h-11 items-center justify-between gap-3 border-b border-border py-2 last:border-b-0">
      {para ? (
        <Link to={para} className="min-w-0 underline-offset-4 hover:underline">
          {dentro}
        </Link>
      ) : (
        dentro
      )}
      <span className={cn('shrink-0 whitespace-nowrap font-mono text-[12px]', cor || 'text-muted-foreground')}>{lado}</span>
    </li>
  )
}

function Selo({ n }: { n: number | null }) {
  if (!n) return null
  return (
    <span className="mr-2 rounded border border-border px-1.5 py-0.5 font-mono text-[11px] leading-none text-muted-foreground">
      R{n}
    </span>
  )
}

function PedeAtencao({ a }: { a: Execucao['atencao'] }) {
  const urgentes = a.passou_do_prazo.length + a.prazo_sem_inicio.length
  const vencidos = a.passou_da_data.total + a.cobrancas_vencidas.length
  const esquecidos =
    a.esquecidos.length + (a.capturas.quantidade > 0 ? 1 : 0) + (a.vontades_sem_resultado.length > 0 ? 1 : 0)
  const total = urgentes + vencidos + esquecidos
  const casa = (o: Execucao['atencao']['esquecidos'][number]['onde']) =>
    o.tipo === 'resultado'
      ? fichaDoResultado(o.id)
      : o.tipo === 'responsabilidade'
        ? fichaDaResponsabilidade(o.id)
        : o.tipo === 'vontade'
          ? fichaDaVontade(o.id)
          : undefined
  return (
    <section className={cartao} aria-label="Pede atenção" data-painel-atencao>
      <h4 className="font-display text-[17px] font-semibold text-foreground">Pede atenção</h4>
      {total === 0 && <p className="mt-2 text-[14px] text-muted-foreground">Nada ficando para trás agora.</p>}
      {a.principal && (
        <p className="mt-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-[14px] text-foreground" data-painel-primeiro>
          <span className="mr-2 font-medium">Primeiro.</span>
          {a.principal.frase}
        </p>
      )}
      {urgentes > 0 && (
        <>
          <p className={cn(rotulo, 'mt-3')}>Prazo do Resultado</p>
          <ul>
            {a.passou_do_prazo.map((r) => (
              <Item key={r.id} para={fichaDoResultado(r.id)} lado={`passou ${ha(-(r.dias ?? 0))}`} cor="text-destructive">
                <Selo n={r.numero} />
                {r.titulo}
              </Item>
            ))}
            {a.prazo_sem_inicio.map((r) => (
              <Item
                key={r.id}
                para={fichaDoResultado(r.id)}
                lado={`${r.sem_avanco_definido ? 'sem avanço' : 'sem início'} · ${dias(r.dias ?? 0)}`}
                cor="text-alerta"
              >
                <Selo n={r.numero} />
                {r.titulo}
              </Item>
            ))}
          </ul>
        </>
      )}
      {vencidos > 0 && (
        <>
          <p className={cn(rotulo, 'mt-4')}>Passou da data</p>
          <ul>
            {a.passou_da_data.avancos.slice(0, 5).map((v) => (
              <Item key={v.id} para={fichaDoAvanco(v.id)} lado={ha(v.dias)} cor="text-destructive">
                {v.titulo}
              </Item>
            ))}
            {a.passou_da_data.total > 5 && (
              <Item para="/" lado="ver em Hoje">
                e mais {a.passou_da_data.total - 5} avanços com a data vencida
              </Item>
            )}
            {a.cobrancas_vencidas.map((v) => (
              <Item key={v.id} para={fichaDoAvanco(v.id)} lado={`cobrar ${ha(v.dias)}`} cor="text-destructive">
                Esperando{v.aguardando ? ` ${v.aguardando}` : ''}: {v.titulo}
              </Item>
            ))}
          </ul>
        </>
      )}
      {esquecidos > 0 && (
        <>
          <p className={cn(rotulo, 'mt-4')}>Esquecido</p>
          <ul>
            {a.esquecidos.slice(0, 5).map((g) => (
              <Item key={g.onde.tipo + g.onde.id} para={casa(g.onde)} lado={`o mais velho ${ha(g.mais_velho_dias)}`}>
                {g.quantidade === 1 ? '1 avanço aberto sem data em ' : `${g.quantidade} avanços abertos sem data em `}
                “{g.onde.titulo}”
              </Item>
            ))}
            {a.capturas.quantidade > 0 && (
              <Item para="/caixa" lado={`a mais velha ${ha(a.capturas.mais_velha_dias)}`}>
                {a.capturas.quantidade === 1 ? '1 captura' : `${a.capturas.quantidade} capturas`} na Caixa sem decisão
              </Item>
            )}
            {a.vontades_sem_resultado.length > 0 && (
              <Item para="/mapa" lado="ver no Mapa">
                {a.vontades_sem_resultado.length === 1
                  ? `A Vontade “${a.vontades_sem_resultado[0].titulo}” não tem Resultado nem avanço`
                  : `${a.vontades_sem_resultado.length} Vontades sem Resultado nem avanço`}
              </Item>
            )}
          </ul>
        </>
      )}
    </section>
  )
}

const ESTADO_RESP = {
  em_dia: { texto: 'em dia', cor: 'text-faisca-tinta' },
  esfriando: { texto: 'esfriando', cor: 'text-alerta' },
  sem_cuidado: { texto: 'sem cuidado', cor: 'text-destructive' },
}

function Responsabilidades({ lista, tempo }: { lista: Execucao['responsabilidades']; tempo: Execucao['tempo'] }) {
  return (
    <section className={cartao} aria-label="Responsabilidades em dia" data-painel-responsabilidades>
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="font-display text-[17px] font-semibold text-foreground">Responsabilidades em dia</h4>
        <span className={rotulo}>12 semanas</span>
      </div>
      {lista.length === 0 && (
        <p className="mt-2 text-[14px] text-muted-foreground">Nenhuma Responsabilidade ativa.</p>
      )}
      <ul className="mt-2">
        {lista.map((r) => {
          const e = ESTADO_RESP[r.estado]
          const feitos = r.semanas.reduce((s, n) => s + n, 0)
          return (
            <li key={r.id} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 py-2 sm:grid-cols-[1fr_11rem_5.5rem]">
              <Link
                to={fichaDaResponsabilidade(r.id)}
                className="min-w-0 text-[14px] text-foreground underline-offset-4 hover:underline"
              >
                {r.titulo}
              </Link>
              <span className={cn('text-right text-[12.5px] sm:order-last', e.cor)}>{e.texto}</span>
              <div
                className="col-span-2 grid grid-cols-12 gap-[3px] sm:col-span-1"
                role="img"
                aria-label={`${feitos} ${feitos === 1 ? 'avanço feito' : 'avanços feitos'} em 12 semanas${r.dias_desde_o_ultimo === null ? '' : `, o último ${ha(r.dias_desde_o_ultimo)}`}`}
              >
                {r.semanas.map((n, i) => (
                  <span
                    key={i}
                    className={cn(
                      'h-4 rounded-[3px]',
                      n === 0 ? 'bg-muted' : n === 1 ? 'bg-faisca-tinta/35' : n <= 3 ? 'bg-faisca-tinta/65' : 'bg-faisca-tinta',
                    )}
                  />
                ))}
              </div>
            </li>
          )
        })}
      </ul>
      <p className={cn(rotulo, 'mt-4')}>Onde foi o tempo</p>
      {tempo.total_minutos > 0 ? (
        <p className="mt-1.5 text-[13.5px] text-muted-foreground">
          <b className="font-medium text-foreground">{horas(tempo.total_minutos)}</b> ditas ao concluir: construir{' '}
          {horas(tempo.construir)}, sustentar {horas(tempo.sustentar)}, livres {horas(tempo.livres)}.
          {tempo.sem_tempo > 0 &&
            ` ${tempo.sem_tempo === 1 ? '1 avanço ficou' : `${tempo.sem_tempo} avanços ficaram`} sem tempo.`}
        </p>
      ) : (
        <p className="mt-1.5 text-[13.5px] text-muted-foreground">
          Aparece quando você responder “Levou quanto?” ao concluir um avanço.
        </p>
      )}
    </section>
  )
}

const DISTANCIAS: { valor: Distancia; nome: string; sinal: string; cor: string }[] = [
  { valor: 'mais_perto', nome: 'mais perto', sinal: '↗', cor: 'text-faisca-tinta' },
  { valor: 'igual', nome: 'igual', sinal: '→', cor: 'text-muted-foreground' },
  { valor: 'mais_longe', nome: 'mais longe', sinal: '↘', cor: 'text-alerta' },
]

/** A pergunta da semana: cada Resultado ativo ficou mais perto, igual ou mais longe? */
function Distancia({ resultados, aoMudar }: { resultados: ResultadoNaLinha[]; aoMudar: () => void | Promise<void> }) {
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const dizer = async (r: ResultadoNaLinha, valor: Distancia) => {
    setOcupado(r.id)
    setErro(null)
    try {
      await op('dizer_distancia', { resultado_id: r.id, resposta: r.distancia?.esta_semana === valor ? '' : valor })
      await aoMudar()
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível guardar a resposta.')
    } finally {
      setOcupado(null)
    }
  }
  const faltam = resultados.filter((r) => !r.distancia?.esta_semana).length
  return (
    <section className={cartao} aria-label="Mais perto, igual ou mais longe" data-painel-distancia>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h4 className="font-display text-[17px] font-semibold text-foreground">
          Nesta semana, ficou mais perto, igual ou mais longe?
        </h4>
        <span className={rotulo}>
          {faltam === 0 ? 'tudo respondido' : faltam === 1 ? 'falta 1' : `faltam ${faltam}`} · 8 semanas
        </span>
      </div>
      <p className="mt-1 text-[13px] text-muted-foreground">
        É a sua leitura, não uma conta. Uma resposta por Resultado, por semana.
      </p>
      {erro && <p className="mt-2 text-[13px] text-destructive">{erro}</p>}
      <ul className="mt-2">
        {resultados.map((r) => {
          const semanas = r.distancia?.semanas ?? []
          return (
            <li
              key={r.id}
              className="flex flex-col gap-x-4 gap-y-2 border-b border-border py-2.5 last:border-b-0 md:flex-row md:items-center"
            >
              <span className="flex min-w-0 flex-1 items-baseline gap-2 text-[14px] text-foreground">
                <Selo n={r.numero} />
                <span className="min-w-0 truncate">{r.titulo}</span>
              </span>
              <span
                className="flex shrink-0 gap-1 font-mono text-[13px]"
                role="img"
                aria-label={`Últimas ${semanas.length} semanas: ${semanas.map((s) => DISTANCIAS.find((d) => d.valor === s)?.nome ?? 'sem resposta').join(', ')}`}
              >
                {semanas.map((s, i) => {
                  const d = DISTANCIAS.find((x) => x.valor === s)
                  return (
                    <span key={i} className={cn('w-3.5 text-center', d ? d.cor : 'text-muted-foreground/40')}>
                      {d ? d.sinal : '·'}
                    </span>
                  )
                })}
              </span>
              <span className="flex shrink-0 overflow-hidden rounded-lg border border-border" role="group" aria-label={`Como ficou ${r.titulo} nesta semana`}>
                {DISTANCIAS.map((d) => {
                  const marcado = r.distancia?.esta_semana === d.valor
                  return (
                    <button
                      key={d.valor}
                      type="button"
                      disabled={ocupado === r.id}
                      aria-pressed={marcado}
                      onClick={() => void dizer(r, d.valor)}
                      className={cn(
                        'min-h-11 flex-1 whitespace-nowrap border-r border-border px-3 text-[13px] last:border-r-0 disabled:opacity-60 md:flex-none',
                        marcado ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/60',
                      )}
                    >
                      <span className={cn('mr-1 font-mono', d.cor)} aria-hidden="true">
                        {d.sinal}
                      </span>
                      {d.nome}
                    </button>
                  )
                })}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Onde foram as horas ditas ao concluir, por Vontade e por Responsabilidade. */
function HorasPorArea({ tempo }: { tempo: Execucao['tempo'] }) {
  const areas = (tempo.por_area ?? []).filter((a) => a.minutos > 0)
  if (areas.length === 0) return null
  const maior = areas[0].minutos
  const ROTULO = { vontade: 'Vontade', responsabilidade: 'Responsabilidade', livre: '' } as const
  return (
    <section className={cartao} aria-label="Horas por área" data-painel-horas>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h4 className="font-display text-[17px] font-semibold text-foreground">Horas por área</h4>
        <span className={rotulo}>{horas(tempo.total_minutos)} ditas ao concluir</span>
      </div>
      <ul className="mt-3 space-y-2.5">
        {areas.map((a) => (
          <li key={a.tipo + a.id} className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 gap-y-1">
            <span className="min-w-0 truncate text-[14px] text-foreground">
              {a.titulo}
              {ROTULO[a.tipo] && <span className="ml-2 text-[12px] text-muted-foreground">{ROTULO[a.tipo]}</span>}
            </span>
            <span className="font-mono text-[12.5px] text-muted-foreground">
              {horas(a.minutos)} · {ex(a.minutos, tempo.total_minutos)}%
            </span>
            <span className="col-span-2 h-1.5 rounded-full bg-muted" aria-hidden="true">
              <span
                className={cn(
                  'block h-full rounded-full',
                  a.tipo === 'vontade' ? 'bg-faisca-tinta' : a.tipo === 'responsabilidade' ? 'bg-faisca-tinta/60' : 'bg-muted-foreground/50',
                )}
                style={{ width: `${Math.max(2, (a.minutos * 100) / maior)}%` }}
              />
            </span>
          </li>
        ))}
      </ul>
      {tempo.sem_tempo > 0 && (
        <p className="mt-3 text-[12.5px] text-muted-foreground">
          {tempo.sem_tempo === 1 ? '1 avanço concluído ficou' : `${tempo.sem_tempo} avanços concluídos ficaram`} sem tempo, fora da conta.
        </p>
      )}
    </section>
  )
}

function ex(parte: number, total: number): number {
  return total > 0 ? Math.round((parte * 100) / total) : 0
}

export function PainelDeExecucao() {
  const [params, setParams] = useSearchParams()
  const pedido = parseInt(params.get('dias') || '', 10)
  const periodo = PERIODOS.some((p) => p.dias === pedido) ? pedido : 30
  const [dados, setDados] = useState<Execucao | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    try {
      const res = await op<Execucao>('ver_execucao', { dias: periodo })
      setDados(res.resultado ?? null)
      setErro(null)
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível carregar o Painel.')
    }
  }, [periodo])
  useEffect(() => {
    void carregar()
  }, [carregar])
  usePegadaMudou(carregar)

  const escolher = (d: number) => {
    const novo = new URLSearchParams(params)
    if (d === 30) novo.delete('dias')
    else novo.set('dias', String(d))
    setParams(novo, { replace: true })
  }

  const e = dados?.entregue
  const c = dados?.no_combinado
  const p = dados?.com_porque
  const alcancados = e?.resultados_alcancados ?? []

  return (
    <section aria-label="Sua execução" className="space-y-4" data-painel-de-execucao>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className={rotulo}>Painel</p>
          <h3 className="font-display text-xl font-semibold text-foreground">Sua execução</h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        <Link
          to="/extrato"
          className="inline-flex min-h-11 items-center rounded-lg border border-border px-3.5 text-[13px] text-foreground hover:bg-muted"
        >
          Extrato para compartilhar
        </Link>
        <div className="flex overflow-hidden rounded-lg border border-border" role="group" aria-label="Período">
          {PERIODOS.map((o) => (
            <button
              key={o.dias}
              type="button"
              onClick={() => escolher(o.dias)}
              aria-pressed={o.dias === periodo}
              className={cn(
                'min-h-11 px-3.5 text-[13px] transition-colors',
                o.dias === periodo ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {o.nome}
            </button>
          ))}
        </div>
        </div>
      </div>

      {erro && !dados && (
        <p className="rounded-2xl border border-border bg-card p-[18px] text-[14px] text-muted-foreground">
          {erro}{' '}
          <button type="button" className="underline underline-offset-4" onClick={() => void carregar()}>
            Tentar de novo
          </button>
        </p>
      )}
      {!dados && !erro && (
        <div className="h-40 animate-pulse rounded-2xl border border-border bg-card" aria-label="Carregando o Painel" />
      )}

      {dados && e && c && p && (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            <Manchete
              nome="Entregue"
              numero={String(e.avancos)}
              unidade={e.avancos === 1 ? 'avanço' : 'avanços'}
              linha={
                alcancados.length === 0
                  ? `Nenhum Resultado alcançado · ${e.resultados_ativos} ${e.resultados_ativos === 1 ? 'ativo' : 'ativos'}`
                  : `${alcancados.length} ${alcancados.length === 1 ? 'Resultado alcançado' : 'Resultados alcançados'} · ${e.resultados_ativos} ${e.resultados_ativos === 1 ? 'ativo' : 'ativos'}`
              }
            >
              {e.avancos > 0 && (
                <Partes
                  partes={[
                    { nome: 'você', valor: e.por_quem.pessoa, cor: 'bg-faisca-tinta' },
                    { nome: 'juntos', valor: e.por_quem.juntos, cor: 'bg-ion/60' },
                    { nome: 'agente', valor: e.por_quem.agente, cor: 'bg-ion' },
                    ...(e.por_quem.sem_registro > 0
                      ? [{ nome: 'sem registro', valor: e.por_quem.sem_registro, cor: 'bg-muted-foreground/50' }]
                      : []),
                  ]}
                />
              )}
              {alcancados.length > 0 && (
                <ul className="mt-3 space-y-1 text-[13px]">
                  {alcancados.map((r) => (
                    <li key={r.id} className="flex items-baseline justify-between gap-2">
                      <Link to={fichaDoResultado(r.id)} className="min-w-0 truncate text-foreground underline-offset-4 hover:underline">
                        <Selo n={r.numero} />
                        {r.titulo}
                      </Link>
                      <span
                        className={cn(
                          'shrink-0 font-mono text-[12px]',
                          r.folga_dias !== null && r.folga_dias < 0 ? 'text-alerta' : 'text-faisca-tinta',
                        )}
                      >
                        {r.folga_dias === null
                          ? 'sem prazo'
                          : r.folga_dias > 0
                            ? `${dias(r.folga_dias)} antes`
                            : r.folga_dias === 0
                              ? 'no prazo'
                              : `${dias(-r.folga_dias)} depois`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Manchete>

            <Manchete
              nome="No combinado"
              numero={c.com_data > 0 ? String(c.percentual) : '–'}
              unidade={c.com_data > 0 ? '%' : undefined}
              linha={
                c.com_data > 0
                  ? `${c.com_data === 1 ? 'do único avanço que tinha' : `dos ${c.com_data} avanços que tinham`} data${c.remarcados > 0 ? ` · ${c.remarcados} ${c.remarcados === 1 ? 'remarcado' : 'remarcados'}` : ''}`
                  : 'Nenhum avanço concluído tinha data'
              }
            >
              {c.com_data > 0 && (
                <Partes
                  partes={[
                    { nome: 'antes', valor: c.antes, cor: 'bg-faisca-tinta' },
                    { nome: 'no dia', valor: c.no_dia, cor: 'bg-faisca-tinta/60' },
                    { nome: 'depois', valor: c.depois, cor: 'bg-alerta' },
                  ]}
                />
              )}
              {c.sem_data > 0 && (
                <p className="mt-2 text-[12.5px] text-muted-foreground">
                  {c.sem_data} sem data, fora da conta
                </p>
              )}
            </Manchete>

            <Manchete
              nome="Com porquê"
              numero={e.avancos > 0 ? String(p.percentual) : '–'}
              unidade={e.avancos > 0 ? '%' : undefined}
              linha={
                e.avancos > 0
                  ? 'do que você fez nasceu de uma Vontade ou Responsabilidade'
                  : 'Nada concluído no período'
              }
            >
              {e.avancos > 0 && (
                <Partes
                  partes={[
                    { nome: 'construir', valor: p.construir, cor: 'bg-faisca-tinta' },
                    { nome: 'sustentar', valor: p.sustentar, cor: 'bg-faisca-tinta/60' },
                    { nome: 'livres', valor: p.livres, cor: 'bg-muted-foreground/50' },
                  ]}
                />
              )}
            </Manchete>
          </div>

          {dados.leitura.length > 0 && (
            <p className="rounded-lg border border-ion/25 bg-ion/5 px-3.5 py-3 text-[14px] text-foreground" data-painel-leitura>
              <span className="mr-2 font-medium text-ion">Leitura.</span>
              {dados.leitura.join(' ')}
            </p>
          )}

          {dados.resultados.length > 0 && <LinhaDoTempo resultados={dados.resultados} hoje={dados.hoje} />}

          {dados.resultados.length > 0 && <Distancia resultados={dados.resultados} aoMudar={carregar} />}

          <HorasPorArea tempo={dados.tempo} />

          <div className="grid gap-4 lg:grid-cols-2">
            <PedeAtencao a={dados.atencao} />
            <Responsabilidades lista={dados.responsabilidades} tempo={dados.tempo} />
          </div>
        </>
      )}
    </section>
  )
}

export default PainelDeExecucao
