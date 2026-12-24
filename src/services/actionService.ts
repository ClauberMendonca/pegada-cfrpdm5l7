import pb from '@/lib/pocketbase/client'
import { ActionItem, ActionKind, EntityContext, ActionStatus } from '@/types/execution'
import { op, lote, LoteItem } from '@/lib/pegada/api'
import { normalizarAvanco, avisarConclusao } from '@/lib/pegada/dia'

export interface CreateActionInput {
  title: string
  /** Ação (padrão) ou compromisso. */
  kind?: ActionKind
  /** O que ficou depois de fazer (o rastro). */
  trail?: string
  /** Quanto tempo levou, em minutos. */
  spent_minutes?: number
  context: EntityContext
  /** A nota: o que é preciso saber antes de agir. */
  description?: string
  project_id?: string
  /**
   * FATIA 3C1 — SOMENTE vínculo DIRETO do Avanço SOLTO (sem project_id), mesmo
   * contrato de ActionItem.responsibility_id. Avanço subordinado envia ''
   * explícito no MESMO patch que define/limpa project_id (nunca herança
   * copiada). Outros métodos (status/foco) continuam OMITINDO este campo.
   */
  responsibility_id?: string
  /** Vínculo direto do avanço sem resultado com uma Vontade (ou a responsabilidade; nunca as duas). */
  wish_id?: string
  /**
   * FATIA 4B2 — Estratégia OPCIONAL (0..1) do MESMO Resultado do Avanço.
   * NOVO AVANÇO / Nenhuma envia ''; REMOÇÃO explícita na edição envia '';
   * manter o vínculo persistido OMITE o campo; escolha nova envia o ID nativo.
   * Avanço solto (sem project_id) envia '' — nunca ID de outro pai. Outros
   * métodos (status/Hoje/nextstep) continuam OMITINDO este campo.
   */
  strategy_id?: string
  /**
   * FATIA 5A — AGENDAMENTO SIMPLES (persistência de intenção, sem tela):
   * planejamento LOCAL do Avanço. Omissão no update PRESERVA o planejamento;
   * enviar '' limpa explicitamente aquele campo. Grupo coerente: com data o
   * fuso é obrigatório; hora/fuso sem data é recusado pela guarda de modelo.
   * Strings tipadas — nunca null; nenhum default de Hoje/UTC/fuso do perfil.
   */
  planned_date?: string
  planned_time?: string
  planned_timezone?: string
  status?: ActionStatus
  is_next_step?: boolean
  is_today_selected?: boolean
  waiting_for?: string
}

export type UpdateActionInput = Partial<CreateActionInput>

// PEGADA — todas as escritas passam pela API do método (/backend/v1/pegada).
// As assinaturas foram mantidas para as telas existentes continuarem iguais.

const EXPAND = {
  expand: 'project_id,project_id.responsibility_id,project_id.wish_id,strategy_id,responsibility_id,wish_id',
}

export const notificarMudanca = () => window.dispatchEvent(new Event('pegada:mudou'))

function linkInput(data: UpdateActionInput): Record<string, unknown> | null {
  const out: Record<string, unknown> = {}
  if (data.project_id !== undefined) out.resultado_id = data.project_id
  if (data.strategy_id !== undefined) out.estrategia_id = data.strategy_id
  if (data.responsibility_id !== undefined) out.responsabilidade_id = data.responsibility_id
  if (data.wish_id !== undefined) out.vontade_id = data.wish_id
  if (data.context !== undefined) out.contexto = data.context
  return Object.keys(out).length ? out : null
}

function editInput(data: UpdateActionInput): Record<string, unknown> | null {
  const out: Record<string, unknown> = {}
  if (data.title !== undefined) out.titulo = data.title
  if (data.kind !== undefined) out.tipo = data.kind
  if (data.description !== undefined) out.nota = data.description
  if (data.planned_date !== undefined) out.quando = data.planned_date
  if (data.planned_time !== undefined) out.hora = data.planned_time
  if (data.waiting_for !== undefined) out.aguardando = data.waiting_for
  if (data.trail !== undefined) out.o_que_ficou = data.trail
  if (data.spent_minutes !== undefined) out.levou_minutos = data.spent_minutes
  return Object.keys(out).length ? out : null
}

const SITUACAO: Record<string, string> = { pronta: 'aberto', aguardando: 'esperando' }

function statusOps(
  current: ActionItem,
  status: ActionStatus,
  reason?: string,
  cobrarEm?: string,
): LoteItem[] {
  const id = current.id
  // Já em Esperando, só o dia de cobrar muda: adiar a cobrança.
  if (status === current.status && !(status === 'aguardando' && cobrarEm !== undefined)) return []
  if (status === 'feita')
    return [{ op: 'concluir_avanco', entrada: { avanco_id: id, o_que_ficou: reason } }]
  if (status === 'cancelada')
    return [{ op: 'cancelar_avanco', entrada: { avanco_id: id, motivo: reason } }]
  const ops: LoteItem[] = []
  if (current.status === 'feita' || current.status === 'cancelada') {
    ops.push({ op: 'reabrir_avanco', entrada: { avanco_id: id } })
  }
  if (status !== 'pronta' || ops.length === 0) {
    ops.push({
      op: 'mudar_situacao_avanco',
      entrada: {
        avanco_id: id,
        situacao: SITUACAO[status] || 'aberto',
        aguardando: reason,
        ...(status === 'aguardando' && cobrarEm !== undefined ? { cobrar_em: cobrarEm } : {}),
      },
    })
  }
  return ops
}

/**
 * Conclui com um toque. "O que ficou?" e "Levou quanto?" vêm depois, numa
 * barra que não trava (avisarConclusao), a não ser que já tenham sido ditos.
 */
async function concluir(
  action: ActionItem,
  ficou?: string,
  desfazer = true,
  minutos?: number,
): Promise<void> {
  await op(
    'concluir_avanco',
    { avanco_id: action.id, o_que_ficou: ficou || undefined, levou_minutos: minutos },
    { desfazer, onDesfeito: notificarMudanca },
  )
  if (!ficou && minutos === undefined) avisarConclusao(action)
}

export const actionService = {
  async list(contextFilter?: EntityContext, projectId?: string): Promise<ActionItem[]> {
    const filters: string[] = []
    if (contextFilter) {
      filters.push(`context = '${contextFilter}'`)
    }
    if (projectId) {
      // Dentro de um resultado, os avanços de todos que participam dele.
      filters.push(`project_id = '${projectId}'`)
    } else {
      // Fora dele, só o que está com a própria pessoa: Hoje, revisão e busca
      // não misturam o trabalho dos colegas.
      const eu = pb.authStore.model?.id
      if (eu) filters.push(`user_id = '${eu}'`)
    }
    const filter = filters.length > 0 ? filters.join(' && ') : ''
    const lista = await pb.collection('actions').getFullList<ActionItem>({
      filter,
      sort: '-created',
      ...EXPAND,
    })
    return lista.map((a) => normalizarAvanco(a))
  },

  async getById(id: string): Promise<ActionItem> {
    return normalizarAvanco(await pb.collection('actions').getOne<ActionItem>(id, EXPAND))
  },

  async create(data: CreateActionInput): Promise<ActionItem> {
    const res = await op<{ avanco_id: string }>('criar_avanco', {
      titulo: data.title,
      tipo: data.kind || 'acao',
      resultado_id: data.project_id || undefined,
      estrategia_id: data.strategy_id || undefined,
      responsabilidade_id: data.project_id ? undefined : data.responsibility_id || undefined,
      vontade_id: data.project_id ? undefined : data.wish_id || undefined,
      contexto: data.context,
      nota: data.description || undefined,
      quando: data.planned_date || undefined,
      hora: data.planned_time || undefined,
      aguardando: data.waiting_for || undefined,
      para_hoje: data.is_today_selected === true,
      principal: data.is_next_step === true,
    })
    const id = res.resultado!.avanco_id
    if (data.status && data.status !== 'pronta' && data.status !== 'aguardando') {
      const created = await actionService.getById(id)
      const ops = statusOps(created, data.status, data.waiting_for)
      if (ops.length) await lote(ops)
    }
    return actionService.getById(id)
  },

  async update(id: string, data: UpdateActionInput): Promise<ActionItem> {
    const current = await actionService.getById(id)
    const ops: LoteItem[] = []
    const edit = editInput(data)
    if (edit) ops.push({ op: 'editar_avanco', entrada: { avanco_id: id, ...edit } })
    const links = linkInput(data)
    if (links) ops.push({ op: 'ligar_avanco', entrada: { avanco_id: id, ...links } })
    if (
      data.is_today_selected !== undefined &&
      data.is_today_selected !== current.is_today_selected
    ) {
      ops.push({
        op: 'escolher_para_hoje',
        entrada: { avanco_id: id, hoje: data.is_today_selected },
      })
    }
    if (data.is_next_step === true && !current.is_next_step) {
      ops.push({ op: 'definir_avanco_principal', entrada: { avanco_id: id } })
    } else if (data.is_next_step === false && current.is_next_step) {
      ops.push({ op: 'definir_avanco_principal', entrada: { avanco_id: '' } })
    }
    let concluirDepois = false
    if (data.status !== undefined && data.status !== current.status) {
      if (data.status === 'feita') concluirDepois = true
      else ops.push(...statusOps(current, data.status, data.waiting_for))
    }
    if (ops.length) await lote(ops)
    if (concluirDepois)
      await concluir(await actionService.getById(id), data.trail, false, data.spent_minutes)
    return actionService.getById(id)
  },

  async setAsNextStep(id: string): Promise<ActionItem> {
    await op(
      'definir_avanco_principal',
      { avanco_id: id },
      { desfazer: true, onDesfeito: notificarMudanca },
    )
    return actionService.getById(id)
  },

  async unsetNextStep(id: string): Promise<ActionItem> {
    const current = await actionService.getById(id)
    if (current.is_next_step) {
      await op(
        'definir_avanco_principal',
        { avanco_id: '' },
        { desfazer: true, onDesfeito: notificarMudanca },
      )
    }
    return actionService.getById(id)
  },

  async setTodaySelected(id: string, selected: boolean): Promise<ActionItem> {
    await op(
      'escolher_para_hoje',
      { avanco_id: id, hoje: selected },
      { desfazer: true, onDesfeito: notificarMudanca },
    )
    return actionService.getById(id)
  },

  /** A ligação que o agente sugeriu está certa: deixa de ser sugestão. */
  async confirmarLigacao(id: string): Promise<void> {
    await op('confirmar_ligacao', { avanco_id: id }, { desfazer: true, onDesfeito: notificarMudanca })
  },

  /** Troca a ligação com um toque. Sem alvo, o avanço fica livre. */
  async trocarLigacao(
    id: string,
    alvo: { resultado?: string; responsabilidade?: string; vontade?: string },
  ): Promise<void> {
    const entrada = alvo.resultado
      ? { resultado_id: alvo.resultado }
      : alvo.responsabilidade
        ? { resultado_id: '', responsabilidade_id: alvo.responsabilidade }
        : alvo.vontade
          ? { resultado_id: '', vontade_id: alvo.vontade }
          : { resultado_id: '', responsabilidade_id: '', vontade_id: '' }
    await op('ligar_avanco', { avanco_id: id, ...entrada }, { desfazer: true, onDesfeito: notificarMudanca })
  },

  /** `cobrarEm` (AAAA-MM-DD ou '') vale ao mover para Esperando: o dia de cobrar. */
  async updateStatus(
    id: string,
    status: ActionStatus,
    reason?: string,
    cobrarEm?: string,
  ): Promise<ActionItem> {
    const current = await actionService.getById(id)
    if (status === 'feita') {
      await concluir(current, reason)
    } else {
      const ops = statusOps(current, status, reason, cobrarEm)
      if (ops.length === 1) {
        await op(ops[0].op, ops[0].entrada, { desfazer: true, onDesfeito: notificarMudanca })
      } else if (ops.length > 1) {
        await lote(ops)
      }
    }
    return actionService.getById(id)
  },

  /** Guarda o que ficou e quanto levou, depois de concluir. */
  async registrarOQueFicou(id: string, ficou?: string, minutos?: number): Promise<void> {
    const entrada: Record<string, unknown> = { avanco_id: id }
    if (ficou !== undefined && ficou.trim()) entrada.o_que_ficou = ficou.trim()
    if (minutos !== undefined) entrada.levou_minutos = minutos
    if (Object.keys(entrada).length === 1) return
    await op('editar_avanco', entrada)
    notificarMudanca()
  },

  async clearAllNextSteps(): Promise<void> {
    await op('definir_avanco_principal', { avanco_id: '' })
  },
}
