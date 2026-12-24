/**
 * O Histórico em linhas: o que foi feito de uma vez aparece uma vez.
 * Um lote (executar_em_lote, triagem da Caixa) vira uma linha só, com a conta
 * do que fez; o mesmo gesto repetido em seguida pela mesma mão (descartar 63
 * capturas uma a uma) também. Cada linha guarda os eventos, para abrir e
 * desfazer um por um.
 * Funções puras (sem banco), para o servidor e para os testes.
 */

/** O evento como ver_historico já devolve (eventView no servidor). */
export interface EventoDoHistorico {
  id: string
  quem: string
  agente_id: string | null
  operacao: string
  resumo: string
  lote: string | null
  proposta_id: string | null
  desfaz: string | null
  desfeito_em: string | null
  quando: string
  origem: string | null
  executado_por: string | null
  motivo: string | null
  sessao: string | null
}

export interface LinhaDoHistorico {
  /** evento: um só; lote: gravados juntos; sequencia: o mesmo gesto repetido em seguida. */
  tipo: 'evento' | 'lote' | 'sequencia'
  /** O id do evento mais recente da linha. */
  id: string
  /** O lote, quando dá para desfazer tudo de uma vez. */
  lote: string | null
  quem: string
  agente_id: string | null
  resumo: string
  quantos: number
  desfeitos: number
  /** Do mais antigo ao mais recente. */
  de: string
  ate: string
  /** Preenchidos só quando valem para todos os eventos da linha. */
  origem: string | null
  executado_por: string | null
  motivo: string | null
  sessao: string | null
  /** Quantos motivos diferentes há na linha (0 quando ninguém disse). */
  motivos: number
  eventos: EventoDoHistorico[]
}

/** Dois gestos iguais com até este intervalo entre eles são a mesma sequência. */
export const INTERVALO_DA_SEQUENCIA_MS = 2 * 60 * 1000
/** A partir de quantos gestos iguais em seguida eles viram uma linha. */
export const MINIMO_DA_SEQUENCIA = 3

/** "N" dá lugar ao número; em "um|vários" fica a forma que combina com ele. */
const FRASES: { [op: string]: string } = {
  capturar: 'Capturou N item|itens',
  editar_captura: 'Editou capturas N vez|vezes',
  descartar_captura: 'Descartou N captura|capturas',
  processar_captura: 'Processou N captura|capturas',
  criar_avanco: 'Criou N avanço|avanços',
  editar_avanco: 'Editou avanços N vez|vezes',
  ligar_avanco: 'Ligou N avanço|avanços',
  confirmar_ligacao: 'Confirmou N ligação|ligações',
  repetir_avanco: 'Repetiu N avanço|avanços',
  concluir_avanco: 'Concluiu N avanço|avanços',
  reabrir_avanco: 'Reabriu N avanço|avanços',
  cancelar_avanco: 'Cancelou N avanço|avanços',
  mudar_situacao_avanco: 'Mudou a situação de avanços N vez|vezes',
  definir_avanco_principal: 'Definiu o avanço principal N vez|vezes',
  escolher_para_hoje: 'Escolheu para hoje N vez|vezes',
  passar_avanco: 'Passou N avanço|avanços',
  devolver_avanco: 'Devolveu N avanço|avanços',
  anotar: 'Fez N anotação|anotações',
  remover_anotacao: 'Removeu N anotação|anotações',
  anexar_referencia: 'Anexou N material|materiais',
  remover_referencia: 'Removeu N material|materiais',
  criar_resultado: 'Criou N resultado|resultados',
  editar_resultado: 'Editou resultados N vez|vezes',
  decidir_resultado: 'Decidiu o destino de resultados N vez|vezes',
  criar_estrategia: 'Criou N estratégia|estratégias',
  editar_estrategia: 'Editou estratégias N vez|vezes',
  arquivar_estrategia: 'Arquivou N estratégia|estratégias',
  criar_responsabilidade: 'Criou N responsabilidade|responsabilidades',
  editar_responsabilidade: 'Editou responsabilidades N vez|vezes',
  arquivar_responsabilidade: 'Arquivou N responsabilidade|responsabilidades',
  criar_vontade: 'Criou N vontade|vontades',
  editar_vontade: 'Editou vontades N vez|vezes',
  arquivar_vontade: 'Arquivou N vontade|vontades',
  excluir: 'Excluiu N item|itens',
  restaurar: 'Restaurou N item|itens',
  desfazer: 'Desfez N mudança|mudanças',
}

function ms(quando: string): number {
  const t = Date.parse(String(quando || '').replace(' ', 'T'))
  return isNaN(t) ? 0 : t
}

function minuscula(s: string): string {
  return s ? s.charAt(0).toLowerCase() + s.slice(1) : s
}

function fraseDe(op: string, n: number, titulos?: { [op: string]: string }): string {
  const f = FRASES[op]
  if (f) return f.replace('N', String(n)).replace(/(\S+)\|(\S+)/, n === 1 ? '$1' : '$2')
  return ((titulos && titulos[op]) || op) + ', ' + n + (n === 1 ? ' vez' : ' vezes')
}

/** A linha de um grupo: "Descartou 14 capturas" ou, misturado, a conta de cada gesto. */
export function resumoDoGrupo(
  eventos: EventoDoHistorico[],
  titulos?: { [op: string]: string },
): string {
  if (eventos.length === 1) return eventos[0].resumo
  const ordem: string[] = []
  const conta: { [op: string]: number } = {}
  for (let i = 0; i < eventos.length; i++) {
    const op = eventos[i].operacao
    if (!conta[op]) {
      conta[op] = 0
      ordem.push(op)
    }
    conta[op]++
  }
  if (ordem.length === 1) return fraseDe(ordem[0], eventos.length, titulos)
  // do que mais houve para o que menos houve
  ordem.sort((a, b) => conta[b] - conta[a])
  const partes = ordem.slice(0, 3).map((op) => minuscula(fraseDe(op, conta[op], titulos)))
  const resto = ordem.length - partes.length
  if (resto > 0) partes.push(resto === 1 ? 'mais 1 gesto' : 'mais ' + resto + ' gestos')
  const fim = partes.pop() as string
  return eventos.length + ' mudanças: ' + partes.join(', ') + ' e ' + fim
}

function comum(eventos: EventoDoHistorico[], campo: 'origem' | 'executado_por' | 'motivo' | 'sessao') {
  const v = eventos[0][campo] || null
  for (let i = 1; i < eventos.length; i++) if ((eventos[i][campo] || null) !== v) return null
  return v
}

function linha(
  tipo: LinhaDoHistorico['tipo'],
  eventos: EventoDoHistorico[],
  titulos?: { [op: string]: string },
): LinhaDoHistorico {
  const primeiro = eventos[0]
  const motivos: { [m: string]: boolean } = {}
  let desfeitos = 0
  let de = primeiro.quando
  let ate = primeiro.quando
  for (let i = 0; i < eventos.length; i++) {
    const e = eventos[i]
    if (e.motivo) motivos[e.motivo] = true
    if (e.desfeito_em) desfeitos++
    if (ms(e.quando) < ms(de)) de = e.quando
    if (ms(e.quando) > ms(ate)) ate = e.quando
  }
  return {
    tipo: eventos.length === 1 ? 'evento' : tipo,
    id: primeiro.id,
    lote: primeiro.lote || null,
    quem: primeiro.quem,
    agente_id: primeiro.agente_id || null,
    resumo: resumoDoGrupo(eventos, titulos),
    quantos: eventos.length,
    desfeitos: desfeitos,
    de: de,
    ate: ate,
    origem: comum(eventos, 'origem'),
    executado_por: comum(eventos, 'executado_por'),
    motivo: comum(eventos, 'motivo'),
    sessao: comum(eventos, 'sessao'),
    motivos: Object.keys(motivos).length,
    eventos: eventos,
  }
}

function mesmaMao(a: EventoDoHistorico, b: EventoDoHistorico): boolean {
  return (
    a.quem === b.quem &&
    (a.agente_id || '') === (b.agente_id || '') &&
    a.operacao === b.operacao &&
    (a.sessao || '') === (b.sessao || '')
  )
}

/**
 * Junta os eventos (do mais recente para o mais antigo) em linhas.
 * O lote fica onde está o seu evento mais recente, mesmo que outra coisa tenha
 * acontecido no meio.
 */
export function emLinhas(
  eventos: EventoDoHistorico[],
  titulos?: { [op: string]: string },
): LinhaDoHistorico[] {
  // cada posição: os eventos de um lote, ou um evento solto
  const grupos: { lote: boolean; eventos: EventoDoHistorico[] }[] = []
  const doLote: { [id: string]: EventoDoHistorico[] } = {}
  for (let i = 0; i < eventos.length; i++) {
    const e = eventos[i]
    if (e.lote) {
      if (doLote[e.lote]) {
        doLote[e.lote].push(e)
        continue
      }
      doLote[e.lote] = [e]
      grupos.push({ lote: true, eventos: doLote[e.lote] })
    } else grupos.push({ lote: false, eventos: [e] })
  }

  const linhas: LinhaDoHistorico[] = []
  let i = 0
  while (i < grupos.length) {
    const g = grupos[i]
    if (g.lote) {
      linhas.push(linha('lote', g.eventos, titulos))
      i++
      continue
    }
    // o mesmo gesto, da mesma mão, em seguida
    const seq = [g.eventos[0]]
    let j = i + 1
    while (j < grupos.length && !grupos[j].lote) {
      const ant = seq[seq.length - 1]
      const prox = grupos[j].eventos[0]
      if (!mesmaMao(ant, prox)) break
      if (Math.abs(ms(ant.quando) - ms(prox.quando)) > INTERVALO_DA_SEQUENCIA_MS) break
      seq.push(prox)
      j++
    }
    if (seq.length >= MINIMO_DA_SEQUENCIA) {
      linhas.push(linha('sequencia', seq, titulos))
      i = j
    } else {
      linhas.push(linha('evento', [g.eventos[0]], titulos))
      i++
    }
  }
  return linhas
}
