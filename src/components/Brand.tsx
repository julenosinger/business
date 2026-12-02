import { clsx } from 'clsx'
import { BRAND_NAME } from '@/lib/brand'

export function Brand({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <span className={clsx('inline-flex min-w-0 items-center gap-2', className)}>
      <img src="/estockmerge.svg" width={36} height={36} alt={compact ? BRAND_NAME : ''} className="size-9 shrink-0" />
      {!compact && <span className="display font-semibold leading-tight">{BRAND_NAME}</span>}
    </span>
  )
}
