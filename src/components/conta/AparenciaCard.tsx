import React from 'react'
import { Monitor, Moon, Sun, SunMoon } from 'lucide-react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { Tema, escolherTema, useTema, useTemaEmUso } from '@/lib/tema'

const OPCOES: { valor: Tema; nome: string; Icone: typeof Sun }[] = [
  { valor: 'auto', nome: 'Automático', Icone: Monitor },
  { valor: 'escuro', nome: 'Escuro', Icone: Moon },
  { valor: 'claro', nome: 'Claro', Icone: Sun },
]

/** Aparência: o tema segue o sistema do aparelho, ou fica fixo no escuro ou no claro. */
export const AparenciaCard: React.FC = () => {
  const tema = useTema()
  const emUso = useTemaEmUso()

  return (
    <Card className="border-border bg-card" data-aparencia>
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2 text-lg font-medium text-foreground">
          <SunMoon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          Aparência
        </CardTitle>
        <CardDescription>Claro ou escuro. A escolha vale para este aparelho.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div role="radiogroup" aria-label="Tema" className="grid grid-cols-3 gap-2">
          {OPCOES.map(({ valor, nome, Icone }) => {
            const marcado = tema === valor
            return (
              <button
                key={valor}
                type="button"
                role="radio"
                aria-checked={marcado}
                onClick={() => escolherTema(valor)}
                className={cn(
                  'flex min-h-11 flex-col items-center justify-center gap-1 rounded-md border px-2 py-2 text-sm sm:flex-row sm:gap-2 sm:px-3 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                  marcado
                    ? 'border-faisca-tinta bg-faisca-suave text-foreground'
                    : 'border-input bg-card text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                <Icone className="h-4 w-4 shrink-0" aria-hidden="true" />
                {nome}
              </button>
            )
          })}
        </div>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {tema === 'auto'
            ? `Segue o sistema do aparelho, que agora está no ${emUso}.`
            : `Fica sempre no ${emUso}, mesmo que o sistema mude.`}
        </p>
      </CardContent>
    </Card>
  )
}
