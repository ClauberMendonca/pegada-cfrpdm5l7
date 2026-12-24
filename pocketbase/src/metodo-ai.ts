/**
 * PEGADA — regras AI-first do método, em TypeScript.
 *
 * Funções puras: não tocam o banco nem os globais da JSVM, então rodam igual
 * no PocketBase e no Node (teste). O núcleo (pegada-core.pb.js) chama daqui:
 *
 *   var ai = require(__hooks + '/lib/gerado/metodo-ai.js')
 *
 * Fonte: pocketbase/src/metodo-ai.ts. O .js em hooks/lib/gerado é gerado por
 * `pnpm build:servidor`; não edite o gerado à mão.
 */
import type { DatasDaEspera, Executor, Origem, Proveniencia, ResultadoOuErro } from './tipos'

export const ORIGENS: Origem[] = ['pessoa_disse', 'agente_deduziu', 'importado', 'app']
export const EXECUTORES: Executor[] = ['pessoa', 'agente', 'juntos']

const MAX_MOTIVO = 1000
const MAX_SESSAO = 200

/** Campos de proveniência que toda escrita aceita, para o esquema das ferramentas. */
export const ESQUEMA_PROVENIENCIA: Record<string, object> = {
  _origem: {
    type: 'string',
    enum: ORIGENS,
    description:
      'de onde veio: pessoa_disse (ela pediu), agente_deduziu (você concluiu sozinho), importado (outro app) ou app',
  },
  _executado_por: {
    type: 'string',
    enum: EXECUTORES,
    description:
      'quem fez o trabalho de verdade: pessoa, agente ou juntos (ex.: ao concluir um avanço)',
  },
  _motivo: {
    type: 'string',
    maxLength: MAX_MOTIVO,
    description: 'por que você fez isto, em uma linha',
  },
  _sessao: {
    type: 'string',
    maxLength: MAX_SESSAO,
    description: 'id ou nome da conversa em que isto foi feito',
  },
}

function texto(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

/**
 * Lê a proveniência de uma entrada. Quem age pelas telas e não diz nada fica
 * com origem "app"; agente que não diz fica sem origem (desconhecida), para o
 * histórico não afirmar o que não sabe.
 */
export function lerProveniencia(
  entrada: Record<string, unknown>,
  tipoDoAtor: string,
): ResultadoOuErro<Proveniencia> {
  const origem = texto(entrada._origem)
  if (origem && ORIGENS.indexOf(origem as Origem) < 0)
    return {
      ok: false,
      codigo: 'ORIGEM_INVALIDA',
      mensagem: '_origem deve ser um de: ' + ORIGENS.join(', ') + '.',
    }
  const executor = texto(entrada._executado_por)
  if (executor && EXECUTORES.indexOf(executor as Executor) < 0)
    return {
      ok: false,
      codigo: 'EXECUTOR_INVALIDO',
      mensagem: '_executado_por deve ser um de: ' + EXECUTORES.join(', ') + '.',
    }
  const padrao: Origem | '' = tipoDoAtor === 'pessoa' ? 'app' : ''
  return {
    ok: true,
    valor: {
      origem: (origem as Origem) || padrao,
      executado_por: executor as Executor | '',
      motivo: texto(entrada._motivo).slice(0, MAX_MOTIVO),
      sessao: texto(entrada._sessao).slice(0, MAX_SESSAO),
    },
  }
}

/** Quem escolheu a ligação (o fio) de um avanço. */
export const LIGACOES = ['pessoa_disse', 'agente_deduziu'] as const

/** Para o esquema de criar_avanco e ligar_avanco. */
export const ESQUEMA_LIGACAO = {
  type: 'string',
  enum: LIGACOES,
  description:
    'quem escolheu a ligação (o fio): pessoa_disse quando ela disse ou confirmou a ligação nesta conversa; agente_deduziu quando você concluiu sozinho. Sem dizer, vale agente_deduziu: a ligação nasce como sugestão e a pessoa confirma ou troca no app. Pedir o avanço não é escolher a ligação.',
}

/**
 * A ligação nasce como sugestão? Só quando um agente liga o avanço a algo sem
 * dizer que a pessoa escolheu essa ligação. Nas telas, quem liga é a pessoa;
 * avanço livre não tem ligação para confirmar.
 */
export function ligacaoSugerida(
  tipoDoAtor: string,
  ligacao: unknown,
  temFio: boolean,
): ResultadoOuErro<boolean> {
  const l = texto(ligacao)
  if (l && (LIGACOES as readonly string[]).indexOf(l) < 0)
    return {
      ok: false,
      codigo: 'LIGACAO_INVALIDA',
      mensagem: 'ligacao deve ser um de: ' + LIGACOES.join(', ') + '.',
    }
  if (!temFio || tipoDoAtor !== 'agente') return { ok: true, valor: false }
  return { ok: true, valor: l !== 'pessoa_disse' }
}

/** Data civil real em AAAA-MM-DD. */
export function ehData(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const [a, m, d] = v.split('-').map(Number)
  const dt = new Date(Date.UTC(a, m - 1, d))
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

/**
 * Calcula as datas da Espera depois de uma mudança.
 * - Entrando em espera: "desde" vira hoje, se ainda não houver.
 * - Saindo de espera: as duas datas se limpam, para a próxima espera começar do zero.
 * - cobrar_em: undefined mantém; '' limpa; data real substitui; não pode ser antes de "desde".
 */
export function datasDaEspera(
  atual: DatasDaEspera,
  esperando: boolean,
  cobrarEm: string | undefined,
  hoje: string,
): ResultadoOuErro<DatasDaEspera> {
  if (!esperando) return { ok: true, valor: { waiting_since: '', follow_up_on: '' } }
  const desde = atual.waiting_since || hoje
  let cobrar = atual.follow_up_on
  if (cobrarEm !== undefined) {
    const c = texto(cobrarEm)
    if (c && !ehData(c))
      return { ok: false, codigo: 'DATA_INVALIDA', mensagem: 'cobrar_em deve ser AAAA-MM-DD.' }
    if (c && c < desde)
      return {
        ok: false,
        codigo: 'COBRAR_ANTES_DA_ESPERA',
        mensagem: 'cobrar_em não pode ser antes do dia em que a espera começou (' + desde + ').',
      }
    cobrar = c
  }
  return { ok: true, valor: { waiting_since: desde, follow_up_on: cobrar } }
}

/** Uma Espera pede cobrança quando a data de cobrar chegou. */
export function esperaParaCobrar(followUpOn: string, hoje: string): boolean {
  return !!followUpOn && followUpOn <= hoje
}
