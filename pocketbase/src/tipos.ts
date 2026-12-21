/**
 * Tipos do método compartilhados entre o servidor (pocketbase/src) e as telas
 * (src/). Só tipos: nada daqui existe em tempo de execução.
 */

/** De onde veio o que foi gravado. */
export type Origem =
  /** a pessoa disse ou pediu, na conversa ou no app */
  | 'pessoa_disse'
  /** o agente concluiu por conta própria (ainda a confirmar pela pessoa) */
  | 'agente_deduziu'
  /** veio de outro app (Todoist, Lembretes, planilha) */
  | 'importado'
  /** feito à mão nas telas do Pegada */
  | 'app'

/** Quem fez o trabalho de verdade, fora do registro. */
export type Executor = 'pessoa' | 'agente' | 'juntos'

/** O que todo evento do histórico sabe sobre a própria origem. */
export interface Proveniencia {
  origem: Origem | ''
  executado_por: Executor | ''
  /** por que a ação foi feita, em uma linha */
  motivo: string
  /** a conversa ou sessão do agente que fez */
  sessao: string
}

/** Campos de Espera de um avanço. Datas em AAAA-MM-DD; '' = sem data. */
export interface DatasDaEspera {
  /** desde quando o avanço espera alguém */
  waiting_since: string
  /** quando cobrar */
  follow_up_on: string
}

export type ResultadoOuErro<T> =
  | { ok: true; valor: T }
  | { ok: false; codigo: string; mensagem: string }
