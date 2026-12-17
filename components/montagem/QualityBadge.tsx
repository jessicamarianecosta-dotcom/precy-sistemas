'use client'

import { Circle } from 'lucide-react'
import { clsx } from 'clsx'
import { getQualityInfo } from '@/lib/montagem/quality'

const LEVEL_STYLES = {
  good: 'bg-success-light text-success',
  ok: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
  bad: 'bg-red-100 text-error dark:bg-red-900/30',
} as const

const DOT_STYLES = {
  good: 'fill-success text-success',
  ok: 'fill-amber-500 text-amber-500',
  bad: 'fill-error text-error',
} as const

export function QualityBadge({
  widthPx,
  heightPx,
  widthMm,
  heightMm,
}: {
  widthPx: number
  heightPx: number
  widthMm: number
  heightMm: number
}) {
  const info = getQualityInfo(widthPx, heightPx, widthMm, heightMm)
  return (
    <span
      className={clsx('inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold', LEVEL_STYLES[info.level])}
      title={`DPI efetivo no tamanho final de impressão: ${info.dpi}`}
    >
      <Circle size={8} className={DOT_STYLES[info.level]} />
      Qualidade: {info.label} ({info.dpi} DPI)
    </span>
  )
}
