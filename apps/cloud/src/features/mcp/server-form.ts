import type { McpAuthKind, McpLane, McpServerView, McpTransport } from '@trend-suite/contracts'

/**
 * 外部 MCP 服务表单的纯逻辑（初值 / 回填 / 校验 / 连接是否变更）：
 * 组件只负责渲染，规则集中在这里便于测试与复用。
 */

export type ServerFormState = {
  id: string | null
  revision: number | null
  name: string
  transport: McpTransport
  url: string
  authKind: McpAuthKind
  authSecret: string
  hasSecret: boolean
  authHint: string | null
  lanes: McpLane[]
  enabled: boolean
  /** 打开编辑时的连接指纹：传输 | 地址 | 认证方式。 */
  originalConnectionKey: string
}

export function connectionKeyOf(transport: McpTransport, url: string, authKind: McpAuthKind): string {
  return `${transport}|${url}|${authKind}`
}

export function emptyServerForm(): ServerFormState {
  return {
    id: null,
    revision: null,
    name: '',
    transport: 'streamable_http',
    url: '',
    authKind: 'none',
    authSecret: '',
    hasSecret: false,
    authHint: null,
    lanes: ['chat', 'section'],
    enabled: true,
    originalConnectionKey: '',
  }
}

export function serverFormFrom(server: McpServerView): ServerFormState {
  return {
    id: server.id,
    revision: server.revision,
    name: server.name,
    transport: server.transport,
    url: server.url,
    authKind: server.authKind,
    authSecret: '',
    hasSecret: server.hasSecret,
    authHint: server.authHint,
    lanes: [...server.lanes],
    enabled: server.enabled,
    originalConnectionKey: connectionKeyOf(server.transport, server.url, server.authKind),
  }
}

/** 校验失败的原因（null = 可以提交）。 */
export function validateServerForm(form: ServerFormState): string | null {
  if (form.name.trim() === '') return '请填写服务名称'
  if (form.url.trim() === '') return '请填写服务地址'
  if (form.lanes.length === 0) return '请至少勾选一个挂载车道'
  return null
}

/** 保存后是否需要立刻拉取工具清单：新建、连接信息变了、或换了令牌。 */
export function connectionChanged(form: ServerFormState): boolean {
  return (
    form.id === null ||
    form.originalConnectionKey !== connectionKeyOf(form.transport, form.url.trim(), form.authKind) ||
    form.authSecret.trim().length > 0
  )
}

/** 勾选 / 取消一条挂载车道（去重保序）。 */
export function toggleLane(lanes: readonly McpLane[], lane: McpLane, checked: boolean): McpLane[] {
  if (!checked) return lanes.filter((item) => item !== lane)
  return lanes.includes(lane) ? [...lanes] : [...lanes, lane]
}
