'use client'

import { useSession } from '@/features/accounts/SessionProvider'
import { OpsModelsPanel } from '@/features/models/ui/OpsModelsPanel'
import { MarketSourcesPanel } from '@/features/market/ui/MarketSourcesPanel'
import { Cpu, TrendingUp } from 'lucide-react'
import { canWriteOpsConfig } from '@/features/shell/ops-role'
import { PageHeader } from '@/components/ops/page-header'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

/**
 * 运营配置（单页 + 页头分段：模型配置 / 行情源）：壳与主题不卸载、面板数据各自
 * 缓存于组件树，切换零路由成本（此前的 /ops/models ↔ /ops/market 跨页切换每次整页
 * 重挂 + 三连发请求，是切换卡顿的根因）。旧双子路由删除（零兼容）。
 */
export default function OpsPage() {
  const session = useSession()
  const user = session.user
  if (!user) return null

  return (
    <Tabs defaultValue="models">
      <PageHeader
        title="运营配置"
        description="模型条目统一维护（内容生成 / 视觉理解 / 语音转写 / 向量嵌入 / 图像生成），按任务槽位绑定主备；行情源决定 K 线取数地址。密钥仅在此管理。"
        actions={
          <TabsList variant="segment">
            <TabsTrigger value="models">
              <Cpu className="size-4" aria-hidden="true" />模型配置
            </TabsTrigger>
            <TabsTrigger value="market">
              <TrendingUp className="size-4" aria-hidden="true" />行情源
            </TabsTrigger>
          </TabsList>
        }
      />
      <TabsContent value="models" className="mt-0">
        <OpsModelsPanel canWrite={canWriteOpsConfig(user.role)} />
      </TabsContent>
      <TabsContent value="market" className="mt-0">
        <MarketSourcesPanel canWrite={canWriteOpsConfig(user.role)} />
      </TabsContent>
    </Tabs>
  )
}
