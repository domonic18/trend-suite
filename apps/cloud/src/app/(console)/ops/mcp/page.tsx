'use client'

import { KeyRound, Plug } from 'lucide-react'
import { useSession } from '@/features/accounts/SessionProvider'
import { McpServersPanel } from '@/features/mcp/ui/McpServersPanel'
import { OutboundMcpPanel } from '@/features/mcp/ui/OutboundMcpPanel'
import { canWriteOpsConfig } from '@/features/shell/ops-role'
import { PageHeader } from '@/components/kit/page-header'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

export default function OpsMcpPage() {
  const session = useSession()
  const user = session.user
  if (!user) return null
  const canWrite = canWriteOpsConfig(user.role)

  return (
    <Tabs defaultValue="inbound">
      <PageHeader
        title="MCP 服务"
        description="接入第三方 MCP 服务并按车道挂给 Agent；也可以把本平台的课程 / 素材 / 生产能力以 MCP 端点对外提供给外部 AI 客户端。"
        actions={
          <TabsList variant="segment">
            <TabsTrigger value="inbound">
              <Plug className="size-4" aria-hidden="true" />
              接入第三方 MCP
            </TabsTrigger>
            <TabsTrigger value="outbound">
              <KeyRound className="size-4" aria-hidden="true" />
              对外提供 MCP 服务
            </TabsTrigger>
          </TabsList>
        }
      />
      <TabsContent value="inbound" className="mt-0">
        <McpServersPanel canWrite={canWrite} />
      </TabsContent>
      <TabsContent value="outbound" className="mt-0">
        <OutboundMcpPanel canWrite={canWrite} />
      </TabsContent>
    </Tabs>
  )
}
