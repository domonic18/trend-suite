'use client'

import { useCallback, useMemo, useState } from 'react'
import type { MediaAssetView } from '@trend-suite/contracts'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { usePolling } from '@/features/lib/usePolling'
import { POLL_MS } from '@/lib/polling'
import { EmptyState, ErrorState, Notice } from '@/components/kit/feedback'
import { PageHeader } from '@/components/kit/page-header'
import { SearchInput, Toolbar, ToolbarCount, ToolbarSpacer } from '@/components/kit/toolbar'
import { Skeleton } from '@/components/ui/skeleton'
import { listAssets } from '../api'
import { MaterialRow } from './MaterialRow'
import { MaterialUploader } from './MaterialUploader'
import { readinessOf } from './processing'

/**
 * 素材库（教师端需求 T4）：视频素材独立上传、收在一处。
 * 不耦合课程——上传不选课、列表不按课程分页；素材与课程的关联在建课勾选时建立。
 */
export function MaterialLibrary() {
  const resource = useAsyncResource(listAssets, [], { errorMessage: '素材列表加载失败' })
  const [actionError, setActionError] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  const assets = resource.data ?? []

  /** 有素材在跑就轮询：三段状态会自己往前推。 */
  const busy = assets.some((asset) => {
    const readiness = readinessOf(asset)
    return readiness === 'running' || readiness === 'queued'
  })

  usePolling(resource.reload, busy ? POLL_MS.active : POLL_MS.idle)

  const onChanged = useCallback(
    (next: MediaAssetView) => {
      resource.setData((prev) => prev?.map((asset) => (asset.id === next.id ? next : asset)) ?? prev)
    },
    [resource],
  )

  const onRemoved = useCallback(
    (assetId: string) => {
      resource.setData((prev) => prev?.filter((asset) => asset.id !== assetId) ?? prev)
    },
    [resource],
  )

  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return assets
    return assets.filter((asset) => asset.fileName.toLowerCase().includes(keyword))
  }, [assets, query])

  return (
    <section>
      <PageHeader title="素材库" className="mt-0 mb-[18px]" />

      {resource.error && !resource.data ? (
        <ErrorState title="素材列表加载失败" message={resource.error} onRetry={resource.reload} />
      ) : null}
      {resource.error && resource.data ? (
        <Notice tone="error" onDismiss={resource.clearError}>
          刷新失败：{resource.error}
        </Notice>
      ) : null}
      {actionError ? (
        <Notice tone="error" onDismiss={() => setActionError(null)}>
          {actionError}
        </Notice>
      ) : null}

      <MaterialUploader onDone={resource.reload} />

      <Toolbar className="mt-6">
        <SearchInput value={query} onChange={setQuery} placeholder="搜索文件名" ariaLabel="搜索文件名" />
        <ToolbarSpacer />
        <ToolbarCount>共 {assets.length} 个素材</ToolbarCount>
      </Toolbar>

      {resource.loading ? (
        <div className="grid gap-2.5" aria-busy="true" aria-live="polite">
          {Array.from({ length: 3 }, (_, index) => (
            <Skeleton key={index} className="h-[74px] w-full rounded-xl" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <EmptyState
          compact
          title={assets.length === 0 ? '还没有素材' : '没有匹配的素材'}
          description={assets.length === 0 ? '把视频拖到上面的上传区，加工完成后就能在建课时勾选。' : undefined}
        />
      ) : (
        <div className="grid gap-2.5">
          {visible.map((asset) => (
            <MaterialRow key={asset.id} asset={asset} onChanged={onChanged} onRemoved={onRemoved} onError={setActionError} />
          ))}
        </div>
      )}
    </section>
  )
}
