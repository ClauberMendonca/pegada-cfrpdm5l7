// PEGADA — Extrato de execução: uma página por período, para mostrar a outra
// pessoa. Fica fora do menu e da moldura do app, porque é feita para ser
// impressa ou salva em PDF. Tudo vem da operação ver_extrato; só o resumo é
// escrito (pelo agente ou pela pessoa) e só vale depois de conferido.
import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ChevronLeft, ChevronRight, Printer } from 'lucide-react'
import { op } from '@/lib/pegada/api'
import { Button } from '@/components/ui/button'
import { Losango } from '@/components/MarcaDeQuem'
import { PegadaSimbolo } from '@/components/PegadaSimbolo'
import { cn } from '@/lib/utils'

type Tipo = 'mes' | 'trimestre' | 'ano'
type Recorte = 'todos' | 'vida' | 'trabalho'

interface ResultadoDoExtrato {
  id: string
  numero: number | null
  titulo: string
  prazo: string
  como_sei: string
  avancos_no_periodo: number
  minutos_no_periodo: number
  alcancado_em?: string
  folga_dias?: number | null
  avancos_ao_todo?: number
  minutos_ao_todo?: number
  venceu_no_periodo?: boolean
  dias_para_o_prazo?: number | null
}

interface Extrato {
  pessoa: string
  periodo: { tipo: Tipo; de: string; ate: string; nome: string; anterior: string; proximo: string }
  contexto: Recorte
  hoje: string
  em_curso: boolean
  entregue: {
    avancos: number
    numero_de: number | null
    numero_ate: number | null
    por_quem: { pessoa: number; juntos: number; agente: number; sem_registro: number }
  }
  no_combinado: { com_data: number; antes: number; no_dia: number; depois: number; sem_data: number; remarcados: number; percentual: number }
  com_porque: { construir: number; sustentar: number; livres: number; percentual: number }
  tempo: { total_minutos: number; construir: number; sustentar: number; livres: number; sem_tempo: number }
  resultados: { alcancados: ResultadoDoExtrato[]; em_aberto: ResultadoDoExtrato[]; com_prazo_no_periodo: number }
  responsabilidades: { id: string; titulo: string; avancos: number; minutos: number; semanas_cuidadas: number; semanas: number; em_dia: boolean }[]
  responsabilidades_em_dia: number
  resumo: { texto: string; autor: 'pessoa' | 'agente'; agente: string | null; conferido: boolean; atualizado_em: string } | null
}

const TIPOS: { tipo: Tipo; nome: string }[] = [
  { tipo: 'mes', nome: 'Mês' },
  { tipo: 'trimestre', nome: 'Trimestre' },
  { tipo: 'ano', nome: 'Ano' },
]
const RECORTES: { c: Recorte; nome: string }[] = [
  { c: 'todos', nome: 'Vida e trabalho' },
  { c: 'trabalho', nome: 'Só trabalho' },
  { c: 'vida', nome: 'Só vida' },
]
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

function dia(d: string): string {
  const [a, m, n] = d.split('-').map(Number)
  return `${n} ${MESES[m - 1]} ${a}`
}
function horas(min: number): string {
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m ? `${h} h ${m} min` : `${h} h`
}
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

function folga(r: ResultadoDoExtrato): { texto: string; cor: string } {
  if (r.folga_dias === null || r.folga_dias === undefined) return { texto: 'alcançado, sem prazo', cor: 'text-faisca-tinta' }
  if (r.folga_dias > 0) return { texto: `alcançado ${plural(r.folga_dias, 'dia', 'dias')} antes`, cor: 'text-faisca-tinta' }
  if (r.folga_dias === 0) return { texto: 'alcançado no prazo', cor: 'text-faisca-tinta' }
  return { texto: `alcançado ${plural(-r.folga_dias, 'dia', 'dias')} depois`, cor: 'text-alerta' }
}

const rotulo = 'font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground'
const segmento = 'min-h-11 px-3.5 text-[13px] transition-colors'

function Selo({ n }: { n: number | null }) {
  if (!n) return <span />
  return (
    <span className="justify-self-start rounded border border-border px-1.5 py-0.5 font-mono text-[11px] leading-none text-muted-foreground">
      R{n}
    </span>
  )
}

function Numero({ nome, valor, ao_lado, linha }: { nome: string; valor: string; ao_lado?: string; linha: string }) {
  return (
    <div className="border-b border-border p-5 last:border-b-0 sm:border-b-0 sm:border-r sm:last:border-r-0">
      <p className={rotulo}>{nome}</p>
      <p className="mt-1.5 font-display text-[38px] font-semibold leading-tight text-foreground">
        {valor}
        {ao_lado && <span className="ml-1.5 text-base font-medium text-muted-foreground">{ao_lado}</span>}
      </p>
      <p className="text-[13px] text-muted-foreground">{linha}</p>
    </div>
  )
}

function Resumo({ x, entrada, aoSalvar }: { x: Extrato; entrada: Record<string, unknown>; aoSalvar: () => void }) {
  const [editando, setEditando] = useState(false)
  const [texto, setTexto] = useState(x.resumo?.texto ?? '')
  const [salvando, setSalvando] = useState(false)
  useEffect(() => {
    setTexto(x.resumo?.texto ?? '')
    setEditando(false)
  }, [x.resumo?.texto, x.periodo.de, x.periodo.ate, x.contexto])

  const salvar = async (t: string) => {
    setSalvando(true)
    try {
      await op('escrever_resumo_do_extrato', { ...entrada, texto: t })
      aoSalvar()
    } finally {
      setSalvando(false)
    }
  }

  if (editando || !x.resumo) {
    return (
      <section aria-label="Resumo do período" className={cn('rounded-lg border border-border p-4', !editando && 'print:hidden')}>
        {!editando ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[14px] text-muted-foreground">
              Sem resumo ainda. Peça ao agente “escreva o resumo do meu Extrato” ou escreva você.
            </p>
            <Button variant="outline" size="sm" onClick={() => setEditando(true)}>
              Escrever o resumo
            </Button>
          </div>
        ) : (
          <>
            <label htmlFor="resumo-do-extrato" className={rotulo}>
              Resumo do período, em até três linhas
            </label>
            <textarea
              id="resumo-do-extrato"
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              maxLength={1200}
              rows={4}
              className="mt-2 w-full rounded-lg border border-input bg-background p-3 text-[15px] text-foreground"
            />
            <div className="mt-2 flex flex-wrap justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setEditando(false)}>
                Cancelar
              </Button>
              <Button size="sm" disabled={salvando || (!texto.trim() && !x.resumo)} onClick={() => void salvar(texto)}>
                {texto.trim() ? 'Salvar' : 'Apagar o resumo'}
              </Button>
            </div>
          </>
        )}
      </section>
    )
  }

  const r = x.resumo
  const doAgente = r.autor === 'agente'
  return (
    <section
      aria-label="Resumo do período"
      // Resumo do agente que a pessoa ainda não conferiu não sai no papel.
      className={cn('rounded-lg border px-4 py-3.5', doAgente ? 'border-ion/25 bg-ion/5' : 'border-border', !r.conferido && 'print:hidden')}
      data-extrato-resumo
    >
      <p className="text-[15px] text-foreground">
        <span className={cn('mr-2 inline-flex items-center gap-2 font-medium', doAgente ? 'text-ion' : 'text-foreground')}>
          {doAgente && <Losango />}
          {doAgente
            ? r.conferido
              ? `Resumo do agente, conferido por ${x.pessoa}.`
              : 'Resumo do agente, a conferir.'
            : 'Resumo.'}
        </span>
        <span className="whitespace-pre-line">{r.texto}</span>
      </p>
      <div className="mt-2.5 flex flex-wrap gap-2 print:hidden">
        {!r.conferido && (
          <Button size="sm" disabled={salvando} onClick={() => void salvar(r.texto)}>
            Conferi, pode sair no Extrato
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={() => setEditando(true)}>
          Editar
        </Button>
      </div>
    </section>
  )
}

export default function ExtratoPage() {
  const [params, setParams] = useSearchParams()
  const p = params.get('p')
  const tipo: Tipo = p === 'trimestre' || p === 'ano' ? p : 'mes'
  const c = params.get('c')
  const recorte: Recorte = c === 'vida' || c === 'trabalho' ? c : 'todos'
  const ref = params.get('ref') || ''
  const [x, setX] = useState<Extrato | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  const entrada = { periodo: tipo, contexto: recorte, ...(ref ? { referencia: ref } : {}) }
  const chave = `${tipo}|${recorte}|${ref}`
  const carregar = useCallback(async () => {
    try {
      const [t, r, f] = chave.split('|')
      const res = await op<Extrato>('ver_extrato', { periodo: t, contexto: r, ...(f ? { referencia: f } : {}) })
      setX(res.resultado ?? null)
      setErro(null)
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível montar o Extrato.')
    }
  }, [chave])
  useEffect(() => {
    void carregar()
  }, [carregar])

  useEffect(() => {
    if (x) document.title = `Extrato de execução · ${x.pessoa} · ${x.periodo.nome}`
    return () => {
      document.title = 'Pegada'
    }
  }, [x])

  const mudar = (novo: Record<string, string | null>) => {
    const n = new URLSearchParams(params)
    for (const [k, v] of Object.entries(novo)) {
      if (v) n.set(k, v)
      else n.delete(k)
    }
    setParams(n, { replace: true })
  }

  // No papel o Extrato sai claro: o tema escuro é desligado só durante a impressão.
  const imprimir = () => {
    const raiz = document.documentElement
    const escuro = raiz.classList.contains('dark')
    const voltar = () => {
      if (escuro) raiz.classList.add('dark')
      window.removeEventListener('afterprint', voltar)
    }
    raiz.classList.remove('dark')
    window.addEventListener('afterprint', voltar)
    window.setTimeout(() => window.print(), 50)
  }

  const e = x?.entregue
  const res = x?.resultados

  return (
    <div className="min-h-screen bg-background text-foreground print:bg-white">
      <div className="mx-auto max-w-[880px] px-4 py-6 sm:px-8 sm:py-10 print:max-w-none print:p-0">
        <nav aria-label="Opções do Extrato" className="mb-6 space-y-3 print:hidden">
          <Link to="/revisao" className="inline-flex min-h-11 items-center gap-2 text-[14px] text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Voltar para a Revisão
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex overflow-hidden rounded-lg border border-border" role="group" aria-label="Tamanho do período">
              {TIPOS.map((t) => (
                <button
                  key={t.tipo}
                  type="button"
                  aria-pressed={t.tipo === tipo}
                  onClick={() => mudar({ p: t.tipo === 'mes' ? null : t.tipo })}
                  className={cn(segmento, t.tipo === tipo ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground')}
                >
                  {t.nome}
                </button>
              ))}
            </div>
            <div className="flex items-center overflow-hidden rounded-lg border border-border">
              <button
                type="button"
                aria-label="Período anterior"
                className="flex min-h-11 min-w-11 items-center justify-center text-muted-foreground hover:text-foreground"
                onClick={() => x && mudar({ ref: x.periodo.anterior })}
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <span className="min-w-[9.5rem] px-1 text-center text-[13px] text-foreground">{x?.periodo.nome ?? '…'}</span>
              <button
                type="button"
                aria-label="Período seguinte"
                disabled={!x || x.periodo.proximo > x.hoje}
                className="flex min-h-11 min-w-11 items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-30"
                onClick={() => x && mudar({ ref: x.periodo.proximo })}
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="flex overflow-hidden rounded-lg border border-border" role="group" aria-label="O que entra">
              {RECORTES.map((r) => (
                <button
                  key={r.c}
                  type="button"
                  aria-pressed={r.c === recorte}
                  onClick={() => mudar({ c: r.c === 'todos' ? null : r.c })}
                  className={cn(segmento, r.c === recorte ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground')}
                >
                  {r.nome}
                </button>
              ))}
            </div>
            <Button variant="forte" className="ml-auto gap-2" onClick={imprimir} disabled={!x}>
              <Printer className="h-4 w-4" aria-hidden="true" /> Imprimir ou salvar em PDF
            </Button>
          </div>
        </nav>

        {erro && !x && (
          <p className="rounded-2xl border border-border bg-card p-[18px] text-[14px] text-muted-foreground">
            {erro}{' '}
            <button type="button" className="underline underline-offset-4" onClick={() => void carregar()}>
              Tentar de novo
            </button>
          </p>
        )}
        {!x && !erro && <div className="h-64 animate-pulse rounded-2xl border border-border bg-card" aria-label="Montando o Extrato" />}

        {x && e && res && (
          <article className="space-y-7" data-extrato>
            <header className="flex items-start justify-between gap-4 border-b border-border pb-5">
              <div>
                <p className={rotulo}>Extrato de execução</p>
                <h1 className="mt-1 font-display text-[26px] font-semibold leading-tight text-foreground sm:text-[30px]">
                  {x.pessoa} · {x.periodo.nome}
                </h1>
                <p className="mt-1 text-[14px] text-muted-foreground">
                  {dia(x.periodo.de)} a {dia(x.periodo.ate)}
                  {x.em_curso ? `, contado até ${dia(x.hoje)}` : ''} ·{' '}
                  {x.contexto === 'todos' ? 'vida e trabalho' : x.contexto === 'trabalho' ? 'só trabalho' : 'só vida'}
                </p>
              </div>
              <PegadaSimbolo className="h-9 w-9 shrink-0" />
            </header>

            <div className="grid rounded-2xl border border-border bg-card sm:grid-cols-3 print:border-black/20 print:bg-transparent">
              <Numero
                nome="Resultados alcançados"
                valor={String(res.alcancados.length)}
                linha={
                  res.alcancados.length === 0
                    ? plural(res.em_aberto.length, 'Resultado em aberto', 'Resultados em aberto')
                    : `${res.alcancados.filter((r) => r.folga_dias === null || r.folga_dias === undefined || r.folga_dias >= 0).length} no prazo ou antes · ${res.em_aberto.length} em aberto`
                }
              />
              <Numero
                nome="Avanços entregues"
                valor={String(e.avancos)}
                linha={
                  e.avancos === 0
                    ? 'Nada concluído no período'
                    : [
                        e.numero_de && e.numero_ate ? (e.numero_de === e.numero_ate ? `AV ${e.numero_de}` : `entre AV ${e.numero_de} e AV ${e.numero_ate}`) : '',
                        x.no_combinado.com_data > 0 ? `${x.no_combinado.percentual}% no combinado` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                }
              />
              <Numero
                nome="Responsabilidades em dia"
                valor={String(x.responsabilidades_em_dia)}
                ao_lado={`de ${x.responsabilidades.length}`}
                linha="cuidadas em pelo menos metade das semanas"
              />
            </div>

            <Resumo x={x} entrada={entrada} aoSalvar={() => void carregar()} />

            <section aria-label="Resultados">
              <h2 className="font-display text-[17px] font-semibold text-foreground">Resultados</h2>
              {res.alcancados.length + res.em_aberto.length === 0 && (
                <p className="mt-2 text-[14px] text-muted-foreground">Nenhum Resultado neste período.</p>
              )}
              <ul className="mt-1">
                {res.alcancados.map((r) => {
                  const f = folga(r)
                  return (
                    <li key={r.id} className="grid grid-cols-[2.75rem_1fr] items-baseline gap-x-2.5 gap-y-0.5 border-b border-border py-3 sm:grid-cols-[2.75rem_1fr_auto]">
                      <Selo n={r.numero} />
                      <div className="min-w-0">
                        <p className="text-[15px] text-foreground">{r.titulo}</p>
                        <p className="text-[13px] text-muted-foreground">
                          {[
                            plural(r.avancos_ao_todo ?? 0, 'avanço', 'avanços'),
                            r.minutos_ao_todo ? horas(r.minutos_ao_todo) : '',
                            r.como_sei ? `como sei: ${r.como_sei}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <p className={cn('col-start-2 font-mono text-[12px] sm:col-start-3 sm:text-right', f.cor)}>
                        {f.texto}
                        <span className="block text-muted-foreground">{dia(r.alcancado_em ?? '')}</span>
                      </p>
                    </li>
                  )
                })}
                {res.em_aberto.map((r) => (
                  <li key={r.id} className="grid grid-cols-[2.75rem_1fr] items-baseline gap-x-2.5 gap-y-0.5 border-b border-border py-3 sm:grid-cols-[2.75rem_1fr_auto]">
                    <Selo n={r.numero} />
                    <div className="min-w-0">
                      <p className="text-[15px] text-foreground">{r.titulo}</p>
                      <p className="text-[13px] text-muted-foreground">
                        {[
                          r.avancos_no_periodo > 0
                            ? `${plural(r.avancos_no_periodo, 'avanço', 'avanços')} no período`
                            : 'nenhum avanço no período',
                          r.minutos_no_periodo ? horas(r.minutos_no_periodo) : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    </div>
                    <p className={cn('col-start-2 font-mono text-[12px] sm:col-start-3 sm:text-right', r.venceu_no_periodo ? 'text-destructive' : 'text-muted-foreground')}>
                      {r.venceu_no_periodo ? 'em aberto, passou do prazo' : 'em aberto'}
                      <span className="block text-muted-foreground">{r.prazo ? `prazo ${dia(r.prazo)}` : 'sem prazo'}</span>
                    </p>
                  </li>
                ))}
              </ul>
            </section>

            <section aria-label="Avanços" className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
              <div>
                <h2 className="font-display text-[17px] font-semibold text-foreground">Avanços</h2>
                <dl className="mt-2 space-y-1.5 text-[14px]">
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">No combinado</dt>
                    <dd className="text-right text-foreground">
                      {x.no_combinado.com_data === 0
                        ? 'nenhum tinha data'
                        : `${x.no_combinado.antes} antes · ${x.no_combinado.no_dia} no dia · ${x.no_combinado.depois} depois`}
                    </dd>
                  </div>
                  {x.no_combinado.remarcados > 0 && (
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">Remarcados</dt>
                      <dd className="text-foreground">{x.no_combinado.remarcados}</dd>
                    </div>
                  )}
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Sem data</dt>
                    <dd className="text-foreground">{x.no_combinado.sem_data}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Quem executou</dt>
                    <dd className="text-right text-foreground">
                      {[
                        `${e.por_quem.pessoa} ${x.pessoa}`,
                        e.por_quem.juntos ? `${e.por_quem.juntos} com o agente` : '',
                        e.por_quem.agente ? `${e.por_quem.agente} o agente` : '',
                        e.por_quem.sem_registro ? `${e.por_quem.sem_registro} sem registro` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">Com porquê</dt>
                    <dd className="text-right text-foreground">
                      {x.com_porque.construir} construir · {x.com_porque.sustentar} sustentar · {x.com_porque.livres} livres
                    </dd>
                  </div>
                </dl>
              </div>
              <div>
                <h2 className="font-display text-[17px] font-semibold text-foreground">Onde foi o tempo</h2>
                {x.tempo.total_minutos > 0 ? (
                  <>
                    <div className="mt-3 flex h-3 gap-0.5 overflow-hidden rounded-[3px]" aria-hidden="true">
                      {x.tempo.construir > 0 && <span className="bg-faisca-tinta print:bg-black" style={{ flexGrow: x.tempo.construir }} />}
                      {x.tempo.sustentar > 0 && <span className="bg-faisca-tinta/60 print:bg-black/55" style={{ flexGrow: x.tempo.sustentar }} />}
                      {x.tempo.livres > 0 && <span className="bg-muted-foreground/50 print:bg-black/25" style={{ flexGrow: x.tempo.livres }} />}
                    </div>
                    <p className="mt-2 text-[14px] text-foreground">
                      Construir {horas(x.tempo.construir)} · Sustentar {horas(x.tempo.sustentar)} · Livres {horas(x.tempo.livres)}
                    </p>
                    <p className="text-[13px] text-muted-foreground">
                      {horas(x.tempo.total_minutos)} ditas ao concluir
                      {x.tempo.sem_tempo > 0 ? `; ${plural(x.tempo.sem_tempo, 'avanço ficou', 'avanços ficaram')} sem tempo` : ''}.
                    </p>
                  </>
                ) : (
                  <p className="mt-2 text-[14px] text-muted-foreground">Nenhum tempo foi dito ao concluir neste período.</p>
                )}
              </div>
            </section>

            {x.responsabilidades.length > 0 && (
              <section aria-label="Responsabilidades">
                <h2 className="font-display text-[17px] font-semibold text-foreground">Responsabilidades</h2>
                <ul className="mt-1">
                  {x.responsabilidades.map((r) => (
                    <li key={r.id} className="flex flex-col gap-x-3 gap-y-0.5 border-b border-border py-2.5 text-[14px] sm:flex-row sm:items-baseline sm:justify-between">
                      <span className="min-w-0 text-foreground">{r.titulo}</span>
                      <span className={cn('shrink-0 font-mono text-[12px] sm:text-right', r.em_dia ? 'text-faisca-tinta' : 'text-muted-foreground')}>
                        {r.semanas_cuidadas} de {plural(r.semanas, 'semana', 'semanas')} · {plural(r.avancos, 'avanço', 'avanços')}
                        {r.minutos ? ` · ${horas(r.minutos)}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <footer className="flex flex-wrap justify-between gap-2 border-t border-border pt-4 text-[12px] text-muted-foreground">
              <span>Gerado pelo Pegada em {dia(x.hoje)}. Números contados pelo app, não digitados.</span>
              <span className="font-mono">pegada · extrato</span>
            </footer>
          </article>
        )}
      </div>
    </div>
  )
}
