'use client'

import { useSession } from '@/features/accounts/SessionProvider'
import { OpsModelsPanel } from '@/features/models/ui/OpsModelsPanel'
import { MarketSourcesPanel } from '@/features/market/ui/MarketSourcesPanel'
import { Cpu, TrendingUp } from 'lucide-react'
import { OpsShell } from '@/features/shell/OpsShell'
import { canWriteOpsConfig } from '@/features/shell/ops-role'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

/**
 * 运营控制台（Sasan settings 模式：单页 + 页头 Tabs）：模型配置与行情源
 * 合并为同页双 tab——壳与主题不卸载、面板数据各自缓存于组件树，
 * 切换零路由成本（此前的 /ops/models ↔ /ops/market 跨页切换每次整页
 * 重挂 + 三连发请求，是切换卡顿的根因）。旧双子路由删除（零兼容）。
 */
export default function OpsPage() {
  const session = useSession()
  const user = session.user
  if (!user) return null

  return (
    <OpsShell>
      <Tabs defaultValue="models">
        <header className="settings-head">
          <h1>运营配置</h1>
          {/* 组切换走分段控件放页头右侧：与内容区的下划线子页签拉开层级
              （此前两层同样式通栏 tab 叠放，激活项被 flex-1 拉成半页宽） */}
          <TabsList variant="segment" className="mb-0">
            <TabsTrigger value="models">
              <Cpu className="size-4" aria-hidden="true" />模型配置
            </TabsTrigger>
            <TabsTrigger value="market">
              <TrendingUp className="size-4" aria-hidden="true" />行情源
            </TabsTrigger>
          </TabsList>
        </header>
        <TabsContent value="models" className="mt-0">
          <OpsModelsPanel canWrite={canWriteOpsConfig(user.role)} />
        </TabsContent>
        <TabsContent value="market" className="mt-0">
          <MarketSourcesPanel canWrite={canWriteOpsConfig(user.role)} />
        </TabsContent>
      </Tabs>
    </OpsShell>
  )
}
