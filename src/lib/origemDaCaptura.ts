// PEGADA — de onde veio uma captura. Quem traz itens de outro app começa o
// texto com a origem entre colchetes: "[Microsoft To Do · Compras] Trocar a
// lâmpada". A Caixa usa isso para agrupar; o texto em si não muda.
const ORIGEM_RE = /^\s*\[([^\]\n]{1,80})\]\s*/

export interface CapturaLida {
  /** A origem escrita entre colchetes, ou '' quando a pessoa capturou direto. */
  origem: string
  /** O texto sem a origem. */
  texto: string
}

export function lerOrigem(raw: string): CapturaLida {
  const m = (raw || '').match(ORIGEM_RE)
  if (!m) return { origem: '', texto: raw || '' }
  const texto = raw.slice(m[0].length)
  // "[ ]" e "[x]" no começo são caixas de lista, não origem.
  const origem = m[1].trim()
  if (origem.length < 2 || !texto.trim()) return { origem: '', texto: raw }
  return { origem, texto }
}

/** Primeira linha não vazia, sem a origem: o que vira título. */
export function primeiraLinha(raw: string, limite = 200): string {
  const linha = lerOrigem(raw)
    .texto.split('\n')
    .map((l) => l.trim())
    .find((l) => l !== '')
  if (!linha) return ''
  return linha.length > limite ? linha.slice(0, limite) : linha
}

export interface CapturaEmPartes {
  origem: string
  /** A primeira linha com texto: o que vira título. */
  titulo: string
  /** As outras linhas: o que vai para a nota. */
  resto: string
}

/** A captura como ela vai virar item: título limpo, e o resto à parte. */
export function partesDaCaptura(raw: string): CapturaEmPartes {
  const { origem, texto } = lerOrigem(raw)
  const linhas = texto.split('\n')
  const i = linhas.findIndex((l) => l.trim() !== '')
  if (i < 0) return { origem, titulo: '', resto: '' }
  return {
    origem,
    titulo: linhas[i].trim(),
    resto: linhas
      .slice(i + 1)
      .join('\n')
      .trim(),
  }
}

export interface GrupoDeCapturas<T> {
  origem: string
  itens: T[]
}

/** Agrupa por origem: os maiores grupos primeiro, o que não tem origem por último. */
export function agruparPorOrigem<T extends { raw_text: string }>(capturas: T[]): GrupoDeCapturas<T>[] {
  const mapa = new Map<string, T[]>()
  for (const c of capturas) {
    const { origem } = lerOrigem(c.raw_text)
    const lista = mapa.get(origem)
    if (lista) lista.push(c)
    else mapa.set(origem, [c])
  }
  return [...mapa.entries()]
    .map(([origem, itens]) => ({ origem, itens }))
    .sort((a, b) => {
      if (!a.origem !== !b.origem) return a.origem ? -1 : 1
      return b.itens.length - a.itens.length || a.origem.localeCompare(b.origem, 'pt-BR')
    })
}
