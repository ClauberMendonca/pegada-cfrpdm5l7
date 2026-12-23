import React from 'react'
import { cn } from '@/lib/utils'
import { Project } from '@/types/execution'
import { formatCalendarDay } from '@/lib/datetime'
import { EntityNumberKind } from '@/lib/entityNumber'
import { EntityNumberBadge } from '@/components/EntityNumberBadge'

/**
 * BLOCO 4C — UMA linha de contexto do resultado: o prazo,
 * SOMENTE quando presentes nos dados já carregados (nunca "Nenhum definido").
 */
export function projectSummaryLine(
  project: Pick<Project, 'deadline'>,
): string {
  const parts: string[] = []
  if (project.deadline) parts.push(`Prazo: ${formatCalendarDay(project.deadline)}`)
  return parts.join(' · ')
}

/**
 * Linha compacta de uma coleção: o título abre a ficha;
 * expande a apresentação completa inline — nunca grava nem alterna status.
 * `summary` (BLOCO 4C) é UMA linha opcional de contexto abaixo do título.
 */
export const ListRow: React.FC<{
  title: string
  open: boolean
  onToggle: () => void
  hint?: React.ReactNode
  summary?: string
  children?: React.ReactNode
  titleClassName?: string
  /** NUMERAÇÃO PERMANENTE — código "P-3"/"A-12" do banco, antes do título. */
  numberKind?: EntityNumberKind
  numberValue?: number | null
  numberEntityId?: string
}> = ({
  title,
  open,
  onToggle,
  hint,
  summary,
  children,
  titleClassName,
  numberKind,
  numberValue,
  numberEntityId,
}) => (
  <div className="rounded-lg border border-border bg-card">
    <div className="flex items-center gap-2 px-3 py-1.5">
      <div className="min-w-0 flex-1">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className={cn(
            'flex min-h-11 w-full items-center gap-2 rounded-md py-1 text-left text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            titleClassName,
          )}
        >
          {numberKind && (
            <EntityNumberBadge kind={numberKind} n={numberValue} entityId={numberEntityId} />
          )}
          <span className="min-w-0 flex-1 break-words line-clamp-2">{title}</span>
          <span
            aria-hidden="true"
            className={cn(
              'shrink-0 text-muted-foreground transition-transform',
              open && 'rotate-90',
            )}
          >
            ›
          </span>
        </button>
        {summary && (
          <p className="px-3 pb-2 -mt-0.5 text-[11px] leading-snug text-muted-foreground line-clamp-1 break-words">
            {summary}
          </p>
        )}
      </div>
      {hint && (
        <span className="shrink-0 self-start pt-3 text-[11px] text-muted-foreground">{hint}</span>
      )}
    </div>
    {open && children && <div className="border-t border-border p-2">{children}</div>}
  </div>
)
