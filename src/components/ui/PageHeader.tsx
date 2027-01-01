import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

interface PageHeaderProps {
  title: string
  eyebrow?: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  children?: ReactNode
  className?: string
  contentClassName?: string
}

export function PageHeader({
  title,
  eyebrow,
  subtitle,
  actions,
  children,
  className,
  contentClassName,
}: PageHeaderProps) {
  return (
    <header
      className={cn(
        'page-header sticky top-[-1rem] z-30 -mx-4 -mt-4 flex flex-col gap-4 border-b-2 border-accent bg-surface px-4 py-4 text-ink shadow-header sm:top-[-1.25rem] sm:-mx-5 sm:-mt-5 sm:px-5 lg:top-[-2rem] lg:-mx-8 lg:-mt-8 lg:px-8 lg:py-5',
        className,
      )}
    >
      <div className={cn('flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between', contentClassName)}>
        <div className="min-w-0">
          {eyebrow ? (
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-secondary">{eyebrow}</p>
          ) : null}
          <h1 className={cn('text-3xl font-bold tracking-tight text-ink', eyebrow && 'mt-1')}>{title}</h1>
          {subtitle ? <div className="mt-1 text-sm font-medium text-muted-foreground">{subtitle}</div> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </header>
  )
}
