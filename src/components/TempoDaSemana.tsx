// PEGADA — o tempo da semana pela lógica do método. Não há relógio: a soma
// vem do "Levou quanto?" respondido ao concluir. Aparece só na Revisão.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { op } from '@/lib/pegada/api'
import { tempoCurto } from '@/lib/pegada/dia'
import { fichaDaResponsabilidade, fichaDaVontade, fichaDoResultado } from '@/lib/pegada/enderecos'
import { usePegadaMudou } from '@/lib/pegada/useMudou'

interface Linha {
  id: string
  titulo: string
  minutos: number
}
interface Tempo {
  total_minutos: number
  construir: number
  sustentar: number
  livres: number
  sem_tempo: number
  por_vontade: Linha[]
  por_responsabilidade: Linha[]
  por_resultado: Linha[]
}

function Grupo({ titulo, linhas, para }: { titulo: string; linhas: Linha[]; para: (id: string) => string }) {
  if (!linhas.length) return null
  return (
    <div className="mt-3">
      <p className="text-[13px] text-muted-foreground">{titulo}</p>
      <ul>
        {linhas.map((l) => (
          <li key={l.id} className="flex min-h-11 items-center justify-between gap-3 text-[15px]">
            <Link to={para(l.id)} className="min-w-0 truncate text-foreground underline-offset-4 hover:underline">
              {l.titulo}
            </Link>
            <span className="shrink-0 tabular-nums text-muted-foreground">{tempoCurto(l.minutos)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function TempoDaSemana() {
  const [tempo, setTempo] = useState<Tempo | null>(null)
  const carregar = () =>
    op<{ tempo?: Tempo }>('ver_resumo_semana', {})
      .then((r) => setTempo(r.resultado?.tempo || null))
      .catch(() => setTempo(null))
  useEffect(() => {
    void carregar()
  }, [])
  usePegadaMudou(carregar)

  if (!tempo) return null
  const total = tempo.total_minutos
  const partes = [
    { nome: 'Construir', dica: 'Vontades', minutos: tempo.construir, cor: 'bg-faisca-tinta' },
    { nome: 'Sustentar', dica: 'Responsabilidades', minutos: tempo.sustentar, cor: 'bg-pegada-info' },
    { nome: 'Livres', dica: 'sem fio', minutos: tempo.livres, cor: 'bg-muted-foreground/40' },
  ].filter((p) => p.minutos > 0)

  return (
    <section aria-label="Tempo da semana" className="rounded-2xl border border-border bg-card p-[18px]" data-tempo-da-semana>
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-base font-semibold text-foreground">Tempo da semana</h3>
        <p className="text-[13px] tabular-nums text-muted-foreground">{total > 0 ? tempoCurto(total) : ''}</p>
      </div>
      {total === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Ainda sem tempo anotado nesta semana. Ao concluir um avanço, toque em quanto levou.
        </p>
      ) : (
        <>
          <div className="mt-3 flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full" aria-hidden>
            {partes.map((p) => (
              <div key={p.nome} className={p.cor} style={{ width: `${(p.minutos / total) * 100}%` }} />
            ))}
          </div>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
            {partes.map((p) => (
              <li key={p.nome} className="flex items-center gap-1.5">
                <span className={`h-2 w-2 rounded-full ${p.cor}`} aria-hidden />
                <span className="text-foreground">{p.nome}</span> ({p.dica}) {tempoCurto(p.minutos)},{' '}
                {Math.round((p.minutos / total) * 100)}%
              </li>
            ))}
          </ul>
          <Grupo titulo="Por Vontade" linhas={tempo.por_vontade} para={fichaDaVontade} />
          <Grupo titulo="Por Responsabilidade" linhas={tempo.por_responsabilidade} para={fichaDaResponsabilidade} />
          <Grupo titulo="Por Resultado" linhas={tempo.por_resultado} para={fichaDoResultado} />
          {tempo.sem_tempo > 0 && (
            <p className="mt-3 text-[13px] text-muted-foreground">
              {tempo.sem_tempo === 1 ? '1 avanço concluído' : `${tempo.sem_tempo} avanços concluídos`} sem tempo anotado.
            </p>
          )}
        </>
      )}
    </section>
  )
}

export default TempoDaSemana
