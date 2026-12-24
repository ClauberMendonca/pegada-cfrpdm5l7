// PEGADA — o fio em pé: de onde o avanço vem, um degrau por linha, ligados por
// um fio vertical. Em cima fica o para quê (vontade ou responsabilidade,
// resultado, estratégia); embaixo, quando `aqui` é dado, o item em que a pessoa
// age, com o nó em verde-volt. O propósito fica no topo da tela
// (PropositoNoTopo), então não entra aqui.
import { Link } from 'react-router-dom'
import { cn } from '@/lib/utils'

export interface NotaDoFio {
  rotulo: 'Vontade' | 'Responsabilidade' | 'Resultado' | 'Estratégia'
  titulo: string
  to?: string
}

export function notasDoFio(fio: {
  vontade?: { titulo: string; to?: string } | null
  responsabilidade?: { titulo: string; to?: string } | null
  resultado?: { titulo: string; to?: string } | null
  estrategia?: { titulo: string; to?: string } | null
}): NotaDoFio[] {
  const notas: NotaDoFio[] = []
  if (fio.vontade) notas.push({ rotulo: 'Vontade', ...fio.vontade })
  else if (fio.responsabilidade) notas.push({ rotulo: 'Responsabilidade', ...fio.responsabilidade })
  if (fio.resultado) notas.push({ rotulo: 'Resultado', ...fio.resultado })
  if (fio.estrategia) notas.push({ rotulo: 'Estratégia', ...fio.estrategia })
  return notas
}

const ROTULO = 'block font-mono text-[11px] font-medium uppercase leading-4 tracking-[0.08em] text-tinta-3'
// O fio: 1 px, do nó deste degrau até o nó do degrau de baixo.
const FIO = 'absolute bottom-[-6px] left-[5.5px] top-[14px] w-px bg-input'

export function FioEmNotas({
  notas,
  aqui,
  continua,
  classeDosDegraus,
  className,
}: {
  notas: NotaDoFio[]
  /** O item em que a pessoa age: o último degrau, em destaque, com o nó verde-volt. */
  aqui?: { rotulo: string; titulo: string }
  /** Sem `aqui`: o fio segue para baixo do último degrau, até o item que vem logo depois na tela. */
  continua?: boolean
  /** Classe dos degraus de cima (para escondê-los onde outro painel já mostra o fio inteiro). */
  classeDosDegraus?: string
  className?: string
}) {
  if (notas.length === 0 && !aqui) return null
  return (
    <ol className={cn('m-0 grid list-none p-0', className)} data-fio-em-notas>
      {notas.map((n, i) => {
        const ultimo = i === notas.length - 1 && !aqui
        return (
          <li key={n.rotulo} className={cn('relative grid grid-cols-[12px_1fr] gap-3', !ultimo && 'pb-3', classeDosDegraus)}>
            {(!ultimo || continua) && <span aria-hidden="true" className={cn(FIO, ultimo && 'bottom-0')} />}
            <span
              aria-hidden="true"
              className="relative ml-[2.5px] mt-1.5 h-[7px] w-[7px] rounded-full border border-input"
            />
            <div className="min-w-0">
              <span className={ROTULO}>{n.rotulo}</span>
              <span className="block break-words text-[13px] leading-[18px] text-muted-foreground">
                {n.to ? (
                  <Link to={n.to} className="underline-offset-4 hover:text-foreground hover:underline">
                    {n.titulo}
                  </Link>
                ) : (
                  n.titulo
                )}
              </span>
            </div>
          </li>
        )
      })}
      {aqui && (
        <li className="relative grid grid-cols-[12px_1fr] gap-3" data-fio-aqui>
          <span aria-hidden="true" className="relative ml-px mt-[5px] h-2.5 w-2.5 rounded-full bg-faisca-tinta" />
          <div className="min-w-0">
            <span className={ROTULO}>{aqui.rotulo}</span>
            <h2 className="mt-0.5 break-words font-display text-2xl font-semibold leading-[30px] tracking-[-0.015em] text-foreground">
              {aqui.titulo}
            </h2>
          </div>
        </li>
      )}
    </ol>
  )
}

export default FioEmNotas
