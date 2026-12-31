import type { EditRevisionKind } from '@trend-suite/contracts'

/** 节编辑器共用的小词表与时间格式（检查器面板与修订历史都读）。 */

export type EditTarget = { kind: 'prose' | 'figure' | 'replay'; line: number }

export const REVISION_LABEL: Record<EditRevisionKind, string> = {
  body: '正文',
  figure_replace: '换图',
  figure_remove: '删图',
  figure_upload: '上传图',
  kline: 'K 线',
  revert: '回退',
}

export const when = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? iso
    : `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
