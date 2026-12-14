// PEGADA — cliente da API do método.
//
// Toda escrita do app passa por aqui (as coleções do núcleo não aceitam
// escrita direta desde a migration 0016). É a mesma API que agentes de IA
// usam pelo MCP: o que a tela faz, a API faz.
import { ClientResponseError } from 'pocketbase'
import { toast } from 'sonner'
import pb from '@/lib/pocketbase/client'

const BASE = '/backend/v1/pegada'

export type Origem = 'pessoa' | 'sugestao_ia'

export interface OpResponse<T = Record<string, unknown>> {
  ok: boolean
  operacao: string
  resultado?: T & { resumo?: string; aviso?: string }
  evento_id?: string | null
  proposta?: Proposta
  mensagem?: string
}

export interface Proposta {
  id: string
  agente_id: string | null
  operacao: string
  entrada: Record<string, unknown>
  resumo: string
  motivo: string
  status: 'pendente' | 'confirmada' | 'recusada' | 'falhou'
  erro: string | null
  criada_em: string
}

export interface EventoHistorico {
  id: string
  quem: 'pessoa' | 'ia_embutida' | 'agente'
  agente_id: string | null
  operacao: string
  resumo: string
  lote: string | null
  proposta_id: string | null
  desfaz: string | null
  desfeito_em: string | null
  quando: string
}

/** Erro de regra do método: traz o código (ex.: REGRA_DO_RASTRO). */
export class RegraError extends Error {
  regra: string
  constructor(message: string, regra: string) {
    super(message)
    this.regra = regra
  }
}

function toError(err: unknown): Error {
  if (err instanceof ClientResponseError) {
    const resp = err.response as { message?: string } | undefined
    const msg = resp?.message || err.message || `Falha (HTTP ${err.status}).`
    // O servidor prefixa a mensagem com o código da regra: "[REGRA_DO_RASTRO] ...".
    const m = msg.match(/^\[([A-Z_]+)\]\s*(.*)$/s)
    if (m) return new RegraError(m[2], m[1])
    return new Error(msg)
  }
  return err instanceof Error ? err : new Error(String(err))
}

async function send<T>(path: string, body?: unknown, origem: Origem = 'pessoa'): Promise<T> {
  try {
    return await pb.send<T>(BASE + path, {
      method: 'POST',
      body: body ?? {},
      headers: origem === 'sugestao_ia' ? { 'X-Pegada-Origem': 'sugestao_ia' } : undefined,
    })
  } catch (err) {
    throw toError(err)
  }
}

export interface OpOptions {
  origem?: Origem
  /** Mostra um aviso com botão Desfazer (gestos de um toque). */
  desfazer?: boolean
  onDesfeito?: () => void
}

export async function op<T = Record<string, unknown>>(
  nome: string,
  entrada: Record<string, unknown> = {},
  opts: OpOptions = {},
): Promise<OpResponse<T>> {
  const res = await send<OpResponse<T>>(`/op/${nome}`, entrada, opts.origem)
  if (res.resultado?.aviso) toast.message(res.resultado.aviso)
  if (opts.desfazer && res.evento_id) {
    const eventId = res.evento_id
    toast(res.resultado?.resumo || 'Feito', {
      action: {
        label: 'Desfazer',
        onClick: () => {
          desfazer(eventId)
            .then(() => {
              toast.success('Desfeito')
              opts.onDesfeito?.()
            })
            .catch((e: Error) => toast.error(e.message))
        },
      },
    })
  }
  return res
}

export interface LoteItem {
  op: string
  entrada?: Record<string, unknown>
}

export async function lote(operacoes: LoteItem[], atomico = true, origem: Origem = 'pessoa') {
  return send<{ lote_id: string; atomico: boolean; resultados: OpResponse[] }>(
    '/lote',
    { operacoes, atomico },
    origem,
  )
}

export async function desfazer(eventoId: string) {
  return send<{ ok: boolean; resumo: string }>(`/desfazer/${eventoId}`)
}

export async function desfazerLote(loteId: string) {
  return send<{ ok: boolean; desfeitos: number }>(`/desfazer-lote/${loteId}`)
}

export async function decidirProposta(id: string, confirmar: boolean) {
  return send<{ ok: boolean; proposta: Proposta }>(
    `/propostas/${id}/${confirmar ? 'confirmar' : 'recusar'}`,
  )
}

export async function criarAgente(nome: string, escopos: string[], limitePorHora?: number) {
  return send<{
    ok: boolean
    token: string
    agente: { id: string; nome: string; escopos: string[]; prefixo: string }
  }>('/agentes', { nome, escopos, limite_por_hora: limitePorHora })
}

export async function mudarEscoposDoAgente(id: string, escopos: string[]) {
  return send<{ ok: boolean }>(`/agentes/${id}/escopos`, { escopos })
}

export async function revogarAgente(id: string) {
  return send<{ ok: boolean }>(`/agentes/${id}/revogar`)
}

// ---- Privacidade da IA -------------------------------------------------
// O texto de cada pedido vai à Anthropic só para gerar a sugestão. A pessoa
// lê esse aviso na primeira vez e pode desligar a IA em Configurações.
export interface EstadoIA {
  disponivel: boolean
  desligada: boolean
  aviso_visto: boolean
}
let estadoIA: Promise<EstadoIA> | null = null
export function lerEstadoIA(forcar = false): Promise<EstadoIA> {
  if (!estadoIA || forcar) {
    estadoIA = send<EstadoIA>('/ia/preferencia').catch((e) => {
      estadoIA = null
      throw e
    })
  }
  return estadoIA
}
export async function gravarEstadoIA(mudanca: { desligada?: boolean; aviso_visto?: true }): Promise<EstadoIA> {
  const novo = await send<EstadoIA>('/ia/preferencia', mudanca)
  estadoIA = Promise.resolve(novo)
  window.dispatchEvent(new Event('pegada:ia-mudou'))
  return novo
}
/** Quem mostra o aviso (AvisoIAHost) se registra aqui; devolve true se a pessoa aceitou. */
let mostrarAviso: (() => Promise<boolean>) | null = null
export function registrarAvisoIA(fn: (() => Promise<boolean>) | null) {
  mostrarAviso = fn
}

/**
 * Todo pedido à IA passa por aqui. `automatico` marca os pedidos que a tela faz
 * sozinha (sugestão ao digitar): eles nunca abrem o aviso, só esperam em silêncio
 * até a pessoa usar a IA por conta própria uma vez.
 */
async function pedirIA<T>(corpo: { tipo: string; texto: string }, automatico = false): Promise<T> {
  const estado = await lerEstadoIA()
  if (estado.desligada) throw new Error('A IA está desligada em Configurações.')
  if (!estado.aviso_visto) {
    if (automatico || !mostrarAviso) throw new Error('A IA espera você ler o aviso de privacidade.')
    const aceitou = await mostrarAviso()
    if (!aceitou) throw new Error('Tudo bem: nada foi enviado à IA.')
    await gravarEstadoIA({ aviso_visto: true })
  }
  return send<T>('/ia/sugerir', corpo)
}

/** Nível 1: pede uma sugestão à IA embutida (não grava nada). */
export async function sugerir(
  tipo: 'resultado' | 'avanco' | 'proposito' | 'captura',
  texto: string,
  automatico = false,
) {
  return pedirIA<{ tipo: string; sugestao: Record<string, string>; origem: string }>({ tipo, texto }, automatico)
}

export type NivelDesdobrar = 'papel' | 'vontade' | 'responsabilidade' | 'resultado' | 'estrategia'
export interface SugestaoDesdobrada {
  titulo: string
  por_que?: string
  contexto?: string
  prazo?: string
  tipo?: string
}

/** Desce um degrau da escada: a IA devolve sugestões selecionáveis (não grava nada). */
export async function desdobrar(nivel: NivelDesdobrar, texto: string): Promise<SugestaoDesdobrada[]> {
  const res = await pedirIA<{ sugestao: { sugestoes?: SugestaoDesdobrada[] } }>({ tipo: `desdobrar_${nivel}`, texto })
  const lista = Array.isArray(res.sugestao?.sugestoes) ? res.sugestao.sugestoes : []
  return lista.filter((x) => x && typeof x.titulo === 'string' && x.titulo.trim()).slice(0, 6)
}

/** Correção gentil: confere se um texto é mesmo um resultado (não grava nada). */
export async function conferirResultado(texto: string): Promise<{ e: string; por_que: string }> {
  const res = await pedirIA<{ sugestao: { e?: string; por_que?: string } }>({ tipo: 'conferir_resultado', texto }, true)
  return { e: String(res.sugestao?.e || ''), por_que: String(res.sugestao?.por_que || '') }
}

/** Endereço do servidor MCP deste app (para conectar agentes). */
export function mcpUrl(): string {
  const base = (import.meta.env.VITE_POCKETBASE_URL || window.location.origin).replace(/\/$/, '')
  return `${base}${BASE}/mcp`
}
