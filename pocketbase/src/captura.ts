/**
 * A captura limpa: o que entra na Caixa vindo de outro app chega com a origem
 * entre colchetes e, nas linhas seguintes, o que o outro app sabia do item
 * ("[Todoist · projeto Objetivo] Licença ANVISA\nPrioridade Todoist: p1").
 * Na hora de virar avanço, resultado ou outro elemento, o título fica só com
 * o que a pessoa escreveu; a origem e o resto vão para a nota.
 * Funções puras (sem banco), para o servidor e para os testes.
 */

/** O mesmo formato que as telas leem em src/lib/origemDaCaptura.ts. */
const ORIGEM_RE = /^\s*\[([^\]\n]{1,80})\]\s*/
export const TITULO_MAXIMO = 200

export interface CapturaLimpa {
  /** A origem escrita entre colchetes, ou '' quando a pessoa capturou direto. */
  origem: string
  /** A primeira linha com texto, sem a origem. */
  titulo: string
  /** As outras linhas, como vieram. */
  resto: string
  /** O que vai para a nota do destino: o resto e, embaixo, de onde veio. */
  nota: string
}

export function limparCaptura(bruto: string, limiteDaNota = 5000): CapturaLimpa {
  const raw = String(bruto || '')
  let origem = ''
  let texto = raw
  const m = raw.match(ORIGEM_RE)
  if (m) {
    const depois = raw.slice(m[0].length)
    // "[ ]" e "[x]" no começo são caixas de lista, não origem.
    if (m[1].trim().length >= 2 && depois.trim()) {
      origem = m[1].trim()
      texto = depois
    }
  }
  const linhas = texto.split('\n')
  let i = 0
  while (i < linhas.length && !linhas[i].trim()) i++
  const primeira = (linhas[i] || '').trim()
  const outras = linhas
    .slice(i + 1)
    .join('\n')
    .replace(/^\s*\n/, '')
    .replace(/\s+$/, '')
  let titulo = primeira
  let resto = outras
  // Primeira linha longa demais: o título é cortado e a linha inteira fica na nota.
  if (primeira.length > TITULO_MAXIMO) {
    titulo = primeira.slice(0, TITULO_MAXIMO - 1).replace(/\s+$/, '') + '…'
    resto = outras ? primeira + '\n' + outras : primeira
  }
  const rodape = origem ? 'Veio de: ' + origem : ''
  let nota = resto && rodape ? resto + '\n\n' + rodape : resto || rodape
  if (nota.length > limiteDaNota) {
    const cabe = Math.max(0, limiteDaNota - (rodape ? rodape.length + 3 : 1))
    nota = resto.slice(0, cabe) + '…' + (rodape ? '\n\n' + rodape : '')
  }
  return { origem, titulo, resto, nota }
}
