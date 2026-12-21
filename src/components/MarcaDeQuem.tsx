import { cn } from '@/lib/utils'

// Quem fez: ponto é pessoa, losango é agente. A forma diz, a cor reforça.

/** Losango em azul gelo: marca o que o agente criou, fez ou propõe. */
export function Losango({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block h-2 w-2 shrink-0 rotate-45 scale-[0.86] bg-ion', className)}
    />
  )
}

/** Ponto em verde-volt: marca o que é da pessoa, quando é preciso dizer. */
export function Ponto({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn('inline-block h-2 w-2 shrink-0 rounded-full bg-faisca-tinta', className)} />
  )
}
