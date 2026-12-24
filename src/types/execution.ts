export type LifeWorkContext = 'todos' | 'vida' | 'trabalho'
export type EntityContext = 'vida' | 'trabalho'

// PEGADA — mapa de nomes: projects = Resultados, actions = Avanços.
// 'futuro' = lista de futuros; 'abandonado' = decisão legítima da revisão.
export type ProjectStatus =
  | 'rascunho'
  | 'futuro'
  | 'ativo'
  | 'pausado'
  | 'concluido'
  | 'abandonado'
  | 'arquivado'

// PEGADA — dois tipos de avanço. Compromisso tem dia e hora marcados com alguém.
export type ActionKind = 'acao' | 'compromisso'

export const ACTION_KIND_LABEL: Record<ActionKind, string> = {
  acao: 'Ação',
  compromisso: 'Compromisso',
}

// Três situações à vista: aberto (pronta), Esperando (aguardando) e feito.
// Cancelada fica para o que foi descartado.
export type ActionStatus = 'pronta' | 'aguardando' | 'feita' | 'cancelada'

export type CaptureStatus =
  | 'pendente'
  | 'convertida_projeto'
  | 'convertida_acao'
  | 'convertida_responsabilidade'
  | 'convertida_estrategia'
  | 'descartada'

export type ProgressLogType = 'executei' | 'resultado_aconteceu' | 'anotacao'

// FATIA 3A — RESPONSABILIDADES: base mínima (fundação da 3B/3C).
// Responsabilidade é um compromisso contínuo assumido (não tarefa, estratégia
// ou Resultado). Sem sequence_number/código R/AV; título não é único (ID
// nativo identifica o grupo). Propósito de vida NÃO é campo nem gerador.
export type ResponsibilityStatus = 'ativa' | 'arquivada'

// FATIA 4A — ESTRATÉGIAS LOCAIS AO RESULTADO: fundação (schema/regras/tipos).
// Estratégia é um grupo de caminho DENTRO de um Resultado (4B dará a interface).
// Sem context/responsibility_id próprios (são os do Resultado vigente), sem
// sequence_number/código, sem subtarefas/tags/ordenação manual ou catálogo
// global. Título não é único (ID nativo identifica o grupo local). Propriedade
// e Resultado-pai são FIXOS; exclusão definitiva não existe pela API comum —
// arquivar/desarquivar é via status.
export type StrategyStatus = 'ativa' | 'arquivada'

export interface Strategy {
  id: string
  user_id: string
  project_id: string // Resultado ao qual pertence — FIXO, imutável pela API
  title: string // simples, até 200; só de espaços é inválido
  description?: string // simples, até 3000; sem HTML/editor rico
  status: StrategyStatus // criação normal começa 'ativa'
  test_signal?: string // PEGADA — sinal de teste da aposta
  created: string
  updated: string
  expand?: {
    user_id?: UserProfile
    project_id?: Project
  }
}

/** PEGADA — Vontade: o que a pessoa quer construir, sem que ninguém cobre. */
export interface Wish {
  id: string
  user_id: string
  title: string
  description?: string
  context: 'vida' | 'trabalho'
  status: 'ativa' | 'arquivada'
  created: string
  updated: string
}

export interface Responsibility {
  id: string
  user_id: string
  title: string // simples, até 200; só de espaços é inválido
  description?: string // simples, até 3000; sem HTML/editor rico
  context: EntityContext // 'vida' | 'trabalho' ('todos' é só filtro)
  status: ResponsibilityStatus // criação normal começa 'ativa'
  chosen_by?: 'mim' | 'para_mim' | '' // PEGADA — escolhida por mim ou para mim
  created: string
  updated: string
  expand?: {
    user_id?: UserProfile
  }
}

export interface UserProfile {
  id: string
  email: string
  name?: string
  timezone?: string
  // FATIA 2A — propósito de vida opcional (users.life_purpose, máx. 500).
  // Fonte canônica: backend. Ausente/vazio = sem propósito.
  life_purpose?: string
  /** 'admin' para quem cuida do sistema (convida e desativa contas). */
  role?: string
  /** Nome do arquivo da foto; vazio = iniciais. */
  avatar?: string
  created: string
  updated: string
}

export interface Project {
  id: string
  user_id: string
  title: string
  context: EntityContext
  status: ProjectStatus
  completion_condition?: string // condição de término
  /** Próxima parada: até onde a rodada de avanços em curso leva, em uma linha. */
  next_stop?: string
  deadline?: string // YYYY-MM-DD
  // NUMERAÇÃO PERMANENTE: número do banco (migration 0009); ausente/0 = indisponível.
  sequence_number?: number
  // FATIA 3A — Responsabilidade do Resultado: 0..1, opcional, vazio por padrão.
  // Ausente/vazio é legítimo (não exige propósito nem grupo fictício "Nenhuma").
  // Vínculo novo exige destino existente, mesmo dono, mesmo contexto e ativa
  // (validado no backend, incl. caminho txApp da conversão).
  responsibility_id?: string
  /** A Vontade de onde o resultado nasce. Nunca junto com responsibility_id. */
  wish_id?: string
  created: string
  updated: string
  expand?: {
    responsibility_id?: Responsibility
    wish_id?: Wish
  }
}

export interface ActionItem {
  id: string
  user_id: string
  project_id?: string
  title: string
  context: EntityContext
  status: ActionStatus
  kind?: ActionKind | ''
  trail?: string // PEGADA — o que ficou depois de fazer (o rastro)
  /** Quanto tempo levou, em minutos, dito ao concluir. */
  spent_minutes?: number
  /** Derivado da data: principal de hoje (ver lib/pegada/dia). */
  is_next_step: boolean
  /** Derivado da data: planned_date é hoje (ver lib/pegada/dia). */
  is_today_selected: boolean
  waiting_for?: string // motivo de aguardando / bloqueada
  /** Em Esperando: desde quando espera e o dia de cobrar (AAAA-MM-DD). */
  waiting_since?: string
  follow_up_on?: string
  /** Um agente deduziu a ligação (o fio) e a pessoa ainda não confirmou. */
  link_suggested?: boolean
  description?: string // a nota: o que é preciso saber antes de agir
  // NUMERAÇÃO PERMANENTE: número do banco (migration 0009); ausente/0 = indisponível.
  sequence_number?: number
  // FATIA 3A — SOMENTE vínculo DIRETO do Avanço SOLTO (sem project_id).
  // Avanço subordinado a Resultado NÃO tem vínculo direto: a responsabilidade
  // EFETIVA é SEMPRE herdada de projects.responsibility_id do Resultado
  // corrente e JAMAIS é gravada no Avanço (nem em logs/tempo). O backend
  // rejeita patch que vá a Resultado mantendo vínculo direto, e não preenche
  // vínculo direto automaticamente ao sair de Resultado. Mesmo nome técnico do
  // campo de projects, sentido definido por este contrato.
  responsibility_id?: string
  /**
   * A Vontade que o avanço SEM resultado realiza, direto. Mesma regra do
   * vínculo direto de responsabilidade: só no avanço sem resultado, e nunca
   * junto com responsibility_id.
   */
  wish_id?: string
  // FATIA 4A — Estratégia OPCIONAL (0..1) do MESMO Resultado do Avanço.
  // Avanço SEM project_id: strategy_id DEVE ser vazio (Estratégia pertence a
  // um Resultado-pai — mesmo com Responsabilidade direta). Vínculo NOVO exige
  // Estratégia ativa; manter o vínculo ORIGINAL persistido é permitido mesmo
  // com ela arquivada (edição histórica); remover/trocar é explícito. Trocar
  // de Resultado mantendo estratégia incompatível é rejeitado pelo backend —
  // resolva ('' ou ativa compatível) no MESMO patch. Conversão de capturas
  // (contrato78) NÃO aceita strategy_id e nada é inferido por default.
  strategy_id?: string
  // FATIA 5A — AGENDAMENTO SIMPLES (persistência de intenção, sem tela):
  // planejamento LOCAL do Avanço — dia-calendário YYYY-MM-DD, hora local
  // HH:mm opcional (vazia = dia inteiro; 00:00 explícita é válida e nunca
  // default) e fuso IANA explícito ou UTC. Vazio canônico dos três = SEM
  // agendamento; com data, fuso é obrigatório; hora/fuso sem data é inválido
  // (recusado pela guarda de modelo). deadline NÃO é data planejada; não há
  // instante UTC derivado — trocar fuso do perfil não reescreve planejamentos.
  planned_date?: string
  planned_time?: string
  planned_timezone?: string
  // FATIA 6A1 — REGISTRO DE CONCLUSÃO (fundação, sem tela): instante UTC da
  // PRIMEIRA conclusão conhecida, gravado SOMENTE pelo backend (guarda de
  // modelo action-completion.pb.js) na operação que efetivamente persistiu a
  // marcação Feito. É âncora histórica mínima, NÃO o Dia do fato e NÃO prova
  // que o status presente seja Feito. Preservado exatamente em qualquer
  // edição/reabertura/reconclusão; legado (antes da 6A1) fica no vazio
  // canônico — sem data inventada/inferida. Não é campo editável no app.
  completed_at?: string
  // FATIA 6B1 — IDENTIDADE OPCIONAL DE OCORRÊNCIA (fundação, sem tela): série
  // recorrente da qual este Avanço é uma ocorrência. Vazios canônicos
  // ('' / 0 / 0) = Avanço comum, SEM identidade. Tupla coerente validada e
  // tornada IMUTÁVEL pelo backend (recurrence-series-guards.pb.js): série
  // informada exige ordinal >= 1 e revisão >= 1 existente na versão corrente
  // da série (nesta fundação, 1); série vazia exige ordinal 0/revisão 0; série
  // do MESMO dono do Avanço. Nada é inferido de planned_date, título,
  // posição de lista, conclusão ou sequence_number — IDs/ordinal/revisão
  // ficam fora do texto. Campos TÉCNICOS: não editáveis pelo cliente comum
  // (guarda de request rejeita presença no payload); o app NÃO os reenvia por
  // spread. Uma ocorrência continua recebendo sequence_number normal.
  recurrence_series_id?: string
  recurrence_ordinal?: number
  recurrence_revision?: number
  created: string
  updated: string
  // expand relation optional
  expand?: {
    project_id?: Project
    responsibility_id?: Responsibility
    wish_id?: Wish
    strategy_id?: Strategy
  }
}

export interface CaptureItem {
  id: string
  user_id: string
  raw_text: string
  status: CaptureStatus
  converted_project_id?: string
  converted_action_id?: string
  converted_responsibility_id?: string
  converted_strategy_id?: string
  created: string
  updated: string
}

export interface ProgressLog {
  id: string
  user_id: string
  project_id?: string
  action_id?: string
  wish_id?: string
  responsibility_id?: string
  text: string
  log_type: ProgressLogType
  date: string // YYYY-MM-DD
  created: string
  updated: string
  expand?: {
    project_id?: Project
    action_id?: ActionItem
  }
}
