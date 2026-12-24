/**
 * Sinais de atrito: onde o uso emperrou, lido do que o Histórico já guarda.
 * Nada é anotado a mais: cada sinal é uma conta sobre os eventos do período.
 * Servem à análise semanal de melhorias, ao lado dos insights do agente.
 *
 * - um_a_um: o mesmo gesto repetido muitas vezes em seguida, fora de um lote
 *   (descartar 63 capturas uma a uma).
 * - corrigido_logo: o item foi editado poucos minutos depois de nascer
 *   (o título veio errado, faltou um campo).
 * - desfeito: o que foi desfeito, e quem tinha feito.
 * - ligacao_trocada: a ligação que o agente deduziu e a pessoa trocou.
 *
 * Funções puras (sem banco), para o servidor e para os testes.
 */

/** Uma mudança como o evento guarda em "changes". */
export interface MudancaDoEvento {
  c: string
  id: string
  k: string
  before?: { [campo: string]: unknown } | null
  after?: { [campo: string]: unknown } | null
}

export interface EventoDoAtrito {
  id: string
  /** pessoa | ia_embutida | agente */
  quem: string
  agente_id: string | null
  operacao: string
  lote: string | null
  /** O evento que este desfez, quando é um desfazer. */
  desfaz: string | null
  quando: string
  mudancas: MudancaDoEvento[]
}

export type TipoDeAtrito = 'um_a_um' | 'corrigido_logo' | 'desfeito' | 'ligacao_trocada'

export interface SinalDeAtrito {
  tipo: TipoDeAtrito
  /** Onde a melhoria provavelmente mora: no app ou em como o agente conduz. */
  area: 'app' | 'agente'
  /** A conta em uma linha, pronta para ler. */
  frase: string
  quantos: number
  /** A operação em que o uso emperrou (a de criação, em corrigido_logo). */
  operacao: string | null
  /** Quem fez o gesto: pessoa ou agente. */
  quem: string
  de: string
  ate: string
  /** um_a_um: quanto tempo a sequência tomou. */
  minutos?: number
  /** corrigido_logo: os campos corrigidos, do mais ao menos frequente. */
  campos?: string[]
  /** ligacao_trocada: quantas sugestões foram decididas no período. */
  de_quantas?: number
}

/** Dois gestos iguais com até este intervalo entre eles são a mesma sequência. */
export const INTERVALO_DO_UM_A_UM_MS = 2 * 60 * 1000
/** A partir de quantos gestos seguidos, um a um, isso vira sinal (acima disso o lote serve melhor). */
export const MINIMO_DO_UM_A_UM = 5
/** Editar até este tempo depois de criar conta como correção. */
export const JANELA_DA_CORRECAO_MS = 10 * 60 * 1000
/** Quantas correções do mesmo tipo fazem um sinal. */
export const MINIMO_DE_CORRECOES = 2

const CAMPOS_DA_LIGACAO = ['project_id', 'strategy_id', 'responsibility_id', 'wish_id']
/** Campos que mudam sozinhos e não contam como correção da pessoa. */
const CAMPOS_DE_SISTEMA = ['link_suggested', 'updated', 'sequence_number']

function ms(quando: string): number {
  const t = Date.parse(String(quando || '').replace(' ', 'T'))
  return isNaN(t) ? 0 : t
}

function ehAgente(quem: string): boolean {
  return quem === 'agente'
}

function nomeDe(op: string | null, titulos?: { [op: string]: string }): string {
  if (!op) return 'uma operação'
  return '"' + ((titulos && titulos[op]) || op) + '"'
}

function vezes(n: number): string {
  return n + (n === 1 ? ' vez' : ' vezes')
}

function umAUm(eventos: EventoDoAtrito[], titulos?: { [op: string]: string }): SinalDeAtrito[] {
  const sinais: SinalDeAtrito[] = []
  let i = 0
  while (i < eventos.length) {
    const primeiro = eventos[i]
    if (primeiro.lote || primeiro.operacao === 'desfazer') {
      i++
      continue
    }
    let j = i + 1
    while (j < eventos.length) {
      const ant = eventos[j - 1]
      const prox = eventos[j]
      if (prox.lote || prox.operacao !== primeiro.operacao) break
      if (prox.quem !== primeiro.quem || (prox.agente_id || '') !== (primeiro.agente_id || '')) break
      if (ms(prox.quando) - ms(ant.quando) > INTERVALO_DO_UM_A_UM_MS) break
      j++
    }
    const n = j - i
    if (n >= MINIMO_DO_UM_A_UM) {
      const de = primeiro.quando
      const ate = eventos[j - 1].quando
      const minutos = Math.max(1, Math.round((ms(ate) - ms(de)) / 60000))
      const doAgente = ehAgente(primeiro.quem)
      sinais.push({
        tipo: 'um_a_um',
        area: doAgente ? 'agente' : 'app',
        frase:
          (doAgente ? 'O agente repetiu ' : 'Você repetiu ') +
          nomeDe(primeiro.operacao, titulos) +
          ' ' +
          vezes(n) +
          ' em seguida, uma a uma, em ' +
          minutos +
          ' min' +
          (doAgente ? ', sem usar o lote' : ''),
        quantos: n,
        operacao: primeiro.operacao,
        quem: primeiro.quem,
        de: de,
        ate: ate,
        minutos: minutos,
      })
    }
    i = j
  }
  return sinais
}

function corrigidoLogo(eventos: EventoDoAtrito[], titulos?: { [op: string]: string }): SinalDeAtrito[] {
  const nascidos: { [chave: string]: { quando: string; quem: string; operacao: string; contado: boolean } } = {}
  const grupos: {
    [chave: string]: { operacao: string; criou: string; editou: string; n: number; de: string; ate: string; campos: { [c: string]: number } }
  } = {}
  const ordem: string[] = []
  for (let i = 0; i < eventos.length; i++) {
    const e = eventos[i]
    if (e.operacao === 'desfazer') continue
    for (let m = 0; m < e.mudancas.length; m++) {
      const mu = e.mudancas[m]
      if (!mu || !mu.c || !mu.id) continue
      const chave = mu.c + ':' + mu.id
      if (mu.k === 'create') {
        nascidos[chave] = { quando: e.quando, quem: e.quem, operacao: e.operacao, contado: false }
        continue
      }
      const nasc = nascidos[chave]
      if (mu.k !== 'update' || !nasc || nasc.contado) continue
      if (e.operacao.indexOf('editar_') !== 0) continue
      if (ms(e.quando) - ms(nasc.quando) > JANELA_DA_CORRECAO_MS) continue
      const campos = Object.keys(mu.after || {}).filter((c) => CAMPOS_DE_SISTEMA.indexOf(c) < 0)
      if (campos.length === 0) continue
      nasc.contado = true
      const g = nasc.operacao + '|' + nasc.quem + '|' + e.quem
      if (!grupos[g]) {
        grupos[g] = { operacao: nasc.operacao, criou: nasc.quem, editou: e.quem, n: 0, de: e.quando, ate: e.quando, campos: {} }
        ordem.push(g)
      }
      grupos[g].n++
      grupos[g].ate = e.quando
      for (let c = 0; c < campos.length; c++) grupos[g].campos[campos[c]] = (grupos[g].campos[campos[c]] || 0) + 1
    }
  }
  const sinais: SinalDeAtrito[] = []
  for (let o = 0; o < ordem.length; o++) {
    const g = grupos[ordem[o]]
    if (g.n < MINIMO_DE_CORRECOES) continue
    const campos = Object.keys(g.campos).sort((a, b) => g.campos[b] - g.campos[a])
    const criou = ehAgente(g.criou) ? 'pelo agente' : 'por você'
    const editou = ehAgente(g.editou) ? 'pelo agente' : 'por você'
    sinais.push({
      tipo: 'corrigido_logo',
      area: ehAgente(g.criou) ? 'agente' : 'app',
      frase:
        g.n +
        ' itens criados ' +
        criou +
        ' com ' +
        nomeDe(g.operacao, titulos) +
        ' foram editados ' +
        editou +
        ' em até ' +
        JANELA_DA_CORRECAO_MS / 60000 +
        ' min',
      quantos: g.n,
      operacao: g.operacao,
      quem: g.editou,
      de: g.de,
      ate: g.ate,
      campos: campos,
    })
  }
  return sinais
}

function desfeitos(eventos: EventoDoAtrito[], titulos?: { [op: string]: string }): SinalDeAtrito[] {
  const porId: { [id: string]: EventoDoAtrito } = {}
  for (let i = 0; i < eventos.length; i++) porId[eventos[i].id] = eventos[i]
  const grupos: { [chave: string]: { operacao: string | null; fez: string; de: string; ate: string; vezes: { [k: string]: boolean } } } = {}
  const ordem: string[] = []
  for (let i = 0; i < eventos.length; i++) {
    const e = eventos[i]
    if (e.operacao !== 'desfazer' || !e.desfaz) continue
    const original = porId[e.desfaz] || null
    const operacao = original ? original.operacao : null
    const fez = original ? original.quem : 'pessoa'
    const g = (operacao || '') + '|' + fez
    if (!grupos[g]) {
      grupos[g] = { operacao: operacao, fez: fez, de: e.quando, ate: e.quando, vezes: {} }
      ordem.push(g)
    }
    grupos[g].ate = e.quando
    // desfazer um lote inteiro é uma decisão só
    grupos[g].vezes[(original && original.lote) || e.desfaz] = true
  }
  const sinais: SinalDeAtrito[] = []
  for (let o = 0; o < ordem.length; o++) {
    const g = grupos[ordem[o]]
    const n = Object.keys(g.vezes).length
    const doAgente = ehAgente(g.fez)
    // um engano da própria pessoa não é sinal; o que o agente fez e foi desfeito, sim
    if (n < (doAgente ? 1 : 2)) continue
    sinais.push({
      tipo: 'desfeito',
      area: doAgente ? 'agente' : 'app',
      frase: nomeDe(g.operacao, titulos) + (doAgente ? ', feita pelo agente,' : '') + ' foi desfeita ' + vezes(n),
      quantos: n,
      operacao: g.operacao,
      quem: g.fez,
      de: g.de,
      ate: g.ate,
    })
  }
  return sinais
}

function ligacaoTrocada(eventos: EventoDoAtrito[]): SinalDeAtrito[] {
  let decididas = 0
  let trocadas = 0
  let de = ''
  let ate = ''
  for (let i = 0; i < eventos.length; i++) {
    const e = eventos[i]
    if (e.operacao === 'desfazer') continue
    for (let m = 0; m < e.mudancas.length; m++) {
      const mu = e.mudancas[m]
      if (!mu || mu.c !== 'actions' || mu.k !== 'update') continue
      const antes = mu.before || {}
      const depois = mu.after || {}
      if (antes.link_suggested !== true || depois.link_suggested !== false) continue
      decididas++
      let trocou = false
      for (let c = 0; c < CAMPOS_DA_LIGACAO.length; c++) if (CAMPOS_DA_LIGACAO[c] in depois) trocou = true
      if (!trocou) continue
      trocadas++
      if (!de) de = e.quando
      ate = e.quando
    }
  }
  if (trocadas === 0) return []
  return [
    {
      tipo: 'ligacao_trocada',
      area: 'agente',
      frase:
        'De ' +
        decididas +
        (decididas === 1 ? ' ligação sugerida' : ' ligações sugeridas') +
        ' pelo agente, você trocou ' +
        trocadas,
      quantos: trocadas,
      operacao: 'ligar_avanco',
      quem: 'pessoa',
      de: de,
      ate: ate,
      de_quantas: decididas,
    },
  ]
}

/**
 * Lê os eventos de um período (em qualquer ordem) e devolve os sinais de
 * atrito, do que mais pesou para o que menos pesou.
 */
export function sinaisDeAtrito(
  eventos: EventoDoAtrito[],
  titulos?: { [op: string]: string },
): SinalDeAtrito[] {
  const emOrdem = eventos.slice().sort((a, b) => ms(a.quando) - ms(b.quando))
  const sinais = umAUm(emOrdem, titulos)
    .concat(corrigidoLogo(emOrdem, titulos))
    .concat(desfeitos(emOrdem, titulos))
    .concat(ligacaoTrocada(emOrdem))
  return sinais.sort((a, b) => b.quantos - a.quantos)
}
