/**
 * Regras do Painel de execução: como o Pegada conta o que foi entregue.
 * Funções puras (sem banco), para o servidor e para os testes.
 */

/** Semanas mostradas na faixa de cada Responsabilidade. */
export const SEMANAS_DA_FAIXA = 12
/** Sem avanço feito há mais do que isto, o Resultado está parado. */
export const DIAS_PARADO = 14
/** Avanço aberto e sem data há mais do que isto está esquecido. */
export const DIAS_ESQUECIDO = 14
/** Prazo de Resultado dentro desta janela, sem nada feito, pede atenção. */
export const DIAS_DE_PRAZO_PERTO = 90

export type Pontualidade = 'antes' | 'no_dia' | 'depois' | 'sem_data'
export type EstadoDoResultado = 'no_ritmo' | 'parado' | 'sem_inicio' | 'sem_avanco' | 'passou_do_prazo'
export type EstadoDaResponsabilidade = 'em_dia' | 'esfriando' | 'sem_cuidado'

function emDias(dia: string): number {
  const p = dia.slice(0, 10).split('-').map(Number)
  return Math.round(Date.UTC(p[0], p[1] - 1, p[2]) / 86400000)
}

/** Quantos dias vão de `de` até `ate` (AAAA-MM-DD). Negativo se `ate` vem antes. */
export function diasEntre(de: string, ate: string): number {
  return emDias(ate) - emDias(de)
}

/** O avanço saiu antes, no dia ou depois do que foi combinado primeiro? */
export function pontualidade(feitoEm: string, combinado: string): Pontualidade {
  if (!combinado) return 'sem_data'
  const d = diasEntre(combinado, feitoEm)
  return d < 0 ? 'antes' : d === 0 ? 'no_dia' : 'depois'
}

/**
 * Como anda um Resultado ativo. Não há porcentagem: ninguém sabe de antemão
 * quantos avanços um Resultado pede. O que se sabe é o ritmo contra o prazo.
 */
export function estadoDoResultado(r: {
  prazo: string
  hoje: string
  feitos: number
  abertos: number
  /** dias desde o último avanço feito; null se nenhum */
  diasParado: number | null
}): EstadoDoResultado {
  if (r.prazo && r.prazo < r.hoje) return 'passou_do_prazo'
  if (r.feitos === 0) return r.abertos === 0 ? 'sem_avanco' : 'sem_inicio'
  if (r.diasParado !== null && r.diasParado > DIAS_PARADO) return 'parado'
  return 'no_ritmo'
}

/** Uma Responsabilidade está em dia quando foi cuidada nas duas últimas semanas. */
export function estadoDaResponsabilidade(diasDesdeOUltimo: number | null): EstadoDaResponsabilidade {
  if (diasDesdeOUltimo === null || diasDesdeOUltimo >= 28) return 'sem_cuidado'
  return diasDesdeOUltimo >= 14 ? 'esfriando' : 'em_dia'
}

/**
 * Em qual quadrinho da faixa cai um dia: 0 é a semana mais antiga e
 * SEMANAS_DA_FAIXA - 1 são os últimos 7 dias. -1 se ficou fora da faixa.
 */
export function semanaDaFaixa(dia: string, hoje: string): number {
  const atras = diasEntre(dia, hoje)
  if (atras < 0) return -1
  const i = SEMANAS_DA_FAIXA - 1 - Math.floor(atras / 7)
  return i < 0 ? -1 : i
}

/** Porcentagem inteira; 0 quando não há total. */
export function porCento(parte: number, total: number): number {
  return total > 0 ? Math.round((parte * 100) / total) : 0
}

// ------------------------------------------------------------------ extrato

export type TipoDePeriodo = 'mes' | 'trimestre' | 'ano'

export interface PeriodoDoExtrato {
  tipo: TipoDePeriodo
  de: string
  ate: string
  /** "dezembro de 2026", "4º trimestre de 2026", "2026" */
  nome: string
  /** um dia dentro do período anterior e do seguinte, para navegar */
  anterior: string
  proximo: string
}

const MESES_POR_EXTENSO = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
]

function iso(ano: number, mes: number, dia: number): string {
  return new Date(Date.UTC(ano, mes, dia)).toISOString().slice(0, 10)
}

/** O mês, trimestre ou ano civil que contém o dia de referência. */
export function periodoDoExtrato(tipo: string, referencia: string): PeriodoDoExtrato {
  const t: TipoDePeriodo = tipo === 'trimestre' || tipo === 'ano' ? tipo : 'mes'
  const p = referencia.slice(0, 10).split('-').map(Number)
  const ano = p[0]
  const mes = p[1] - 1
  const inicio = t === 'ano' ? 0 : t === 'trimestre' ? mes - (mes % 3) : mes
  const meses = t === 'ano' ? 12 : t === 'trimestre' ? 3 : 1
  const nome =
    t === 'ano'
      ? String(ano)
      : t === 'trimestre'
        ? Math.floor(mes / 3) + 1 + 'º trimestre de ' + ano
        : MESES_POR_EXTENSO[mes] + ' de ' + ano
  return {
    tipo: t,
    de: iso(ano, inicio, 1),
    ate: iso(ano, inicio + meses, 0),
    nome: nome,
    anterior: iso(ano, inicio - meses, 1),
    proximo: iso(ano, inicio + meses, 1),
  }
}

/**
 * Semanas do período que já passaram (contadas de 7 em 7 dias a partir do
 * primeiro dia). Um período que ainda não começou tem 0.
 */
export function semanasCorridas(de: string, ate: string, hoje: string): number {
  const fim = hoje < ate ? hoje : ate
  const d = diasEntre(de, fim)
  return d < 0 ? 0 : Math.floor(d / 7) + 1
}

/** No Extrato, uma Responsabilidade está em dia se foi cuidada em pelo menos metade das semanas. */
export function cuidadaNoPeriodo(semanasComCuidado: number, semanas: number): boolean {
  return semanas > 0 && semanasComCuidado * 2 >= semanas
}

// ------------------------------------------------------------------ atenção e distância

/** A segunda-feira da semana de um dia (AAAA-MM-DD). */
export function segundaDe(dia: string): string {
  const d = new Date(dia + 'T00:00:00Z')
  const desde = (d.getUTCDay() + 6) % 7
  d.setUTCDate(d.getUTCDate() - desde)
  return d.toISOString().slice(0, 10)
}

export const DISTANCIAS = ['mais_perto', 'igual', 'mais_longe']
export const SEMANAS_DE_DISTANCIA = 8

interface ResumoParaAtencao {
  id: string
  numero?: number | null
  titulo: string
  dias?: number | null
}
export interface AtencaoParaEscolher {
  passou_do_prazo: ResumoParaAtencao[]
  prazo_sem_inicio: ResumoParaAtencao[]
  cobrancas_vencidas: { id: string; titulo: string; aguardando?: string; dias: number }[]
  passou_da_data: { total: number; avancos: { id: string; titulo: string; dias: number }[] }
  esquecidos: { onde: { tipo: string; id: string; titulo: string }; quantidade: number; mais_velho_dias: number }[]
}
export interface PontoDeAtencao {
  tipo: 'passou_do_prazo' | 'prazo_sem_inicio' | 'cobranca_vencida' | 'passou_da_data' | 'esquecidos'
  id: string
  alvo: 'resultado' | 'avanco' | 'responsabilidade' | 'vontade' | 'livre'
  frase: string
}

function dias(n: number): string {
  return n === 1 ? '1 dia' : n + ' dias'
}
function nomeDoResultado(r: ResumoParaAtencao): string {
  return (r.numero ? 'R' + r.numero + ' ' : '') + '"' + r.titulo + '"'
}

/**
 * Um ponto de atenção só, o mais sério: Resultado que passou do prazo, depois
 * prazo perto sem nenhum avanço feito, cobrança vencida, avanço que passou da
 * data há mais de uma semana e, por fim, o maior grupo de esquecidos. Devolve
 * null quando nada pede atenção.
 */
export function pontoDeAtencao(a: AtencaoParaEscolher): PontoDeAtencao | null {
  if (a.passou_do_prazo.length > 0) {
    const r = a.passou_do_prazo.slice().sort((x, y) => (x.dias ?? 0) - (y.dias ?? 0))[0]
    return {
      tipo: 'passou_do_prazo',
      id: r.id,
      alvo: 'resultado',
      frase: 'O Resultado ' + nomeDoResultado(r) + ' passou do prazo há ' + dias(Math.abs(r.dias ?? 0)) + '.',
    }
  }
  if (a.prazo_sem_inicio.length > 0) {
    const r = a.prazo_sem_inicio.slice().sort((x, y) => (x.dias ?? 0) - (y.dias ?? 0))[0]
    return {
      tipo: 'prazo_sem_inicio',
      id: r.id,
      alvo: 'resultado',
      frase:
        'O Resultado ' + nomeDoResultado(r) + ' tem prazo em ' + dias(r.dias ?? 0) + ' e ainda não tem nenhum avanço feito.',
    }
  }
  if (a.cobrancas_vencidas.length > 0) {
    const c = a.cobrancas_vencidas.slice().sort((x, y) => y.dias - x.dias)[0]
    return {
      tipo: 'cobranca_vencida',
      id: c.id,
      alvo: 'avanco',
      frase:
        'Em Esperando, "' + c.titulo + '" passou do dia de cobrar há ' + dias(c.dias) + (c.aguardando ? ' (' + c.aguardando + ').' : '.'),
    }
  }
  const velho = a.passou_da_data.avancos[0]
  if (velho && velho.dias > 7) {
    return {
      tipo: 'passou_da_data',
      id: velho.id,
      alvo: 'avanco',
      frase: 'O avanço "' + velho.titulo + '" passou da data há ' + dias(velho.dias) + '.',
    }
  }
  if (a.esquecidos.length > 0) {
    const g = a.esquecidos.slice().sort((x, y) => y.mais_velho_dias - x.mais_velho_dias)[0]
    return {
      tipo: 'esquecidos',
      id: g.onde.id,
      alvo: g.onde.tipo as PontoDeAtencao['alvo'],
      frase:
        (g.quantidade === 1 ? 'Há 1 avanço sem data' : 'Há ' + g.quantidade + ' avanços sem data') +
        ' em "' + g.onde.titulo + '", o mais antigo há ' + dias(g.mais_velho_dias) + '.',
    }
  }
  return null
}
