/**
 * Tema do app. A escolha fica neste aparelho (localStorage), porque o claro ou
 * o escuro dependem da tela e do lugar em que a pessoa está, não da conta.
 * "auto" (padrão) segue o sistema e acompanha quando ele muda.
 * public/tema.js aplica a mesma regra antes de o React subir, para não piscar.
 */
import { useSyncExternalStore } from 'react'

export type Tema = 'auto' | 'escuro' | 'claro'

const CHAVE = 'pegada-tema'
const COR_DA_BARRA = { escuro: '#0A0C0F', claro: '#F4F5F2' }
const ouvintes = new Set<() => void>()
const sistema = () => window.matchMedia('(prefers-color-scheme: dark)')

export function lerTema(): Tema {
  try {
    const t = localStorage.getItem(CHAVE)
    return t === 'escuro' || t === 'claro' ? t : 'auto'
  } catch {
    return 'auto'
  }
}

/** O tema que vale agora, já resolvido o "auto". */
export function temaEmUso(): 'escuro' | 'claro' {
  const t = lerTema()
  if (t === 'auto') return sistema().matches ? 'escuro' : 'claro'
  return t
}

function aplicar() {
  const emUso = temaEmUso()
  document.documentElement.classList.toggle('dark', emUso === 'escuro')
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', COR_DA_BARRA[emUso])
  ouvintes.forEach((f) => f())
}

export function escolherTema(t: Tema) {
  try {
    if (t === 'auto') localStorage.removeItem(CHAVE)
    else localStorage.setItem(CHAVE, t)
  } catch {
    /* sem localStorage a escolha vale só até recarregar */
  }
  aplicar()
}

/** Liga o acompanhamento do sistema e de outras abas. Chamado uma vez, em main.tsx. */
export function acompanharTema() {
  aplicar()
  sistema().addEventListener('change', aplicar)
  window.addEventListener('storage', (e) => {
    if (e.key === CHAVE) aplicar()
  })
}

function assinar(f: () => void) {
  ouvintes.add(f)
  return () => {
    ouvintes.delete(f)
  }
}

/** A escolha da pessoa: auto, escuro ou claro. */
export const useTema = () => useSyncExternalStore(assinar, lerTema)
/** O tema que vale agora. */
export const useTemaEmUso = () => useSyncExternalStore(assinar, temaEmUso)
