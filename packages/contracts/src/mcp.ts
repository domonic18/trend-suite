import { z } from 'zod'
import { idShape } from './ids'

export const apiTokenScope = z.enum(['read', 'read_write'])
export type ApiTokenScope = z.infer<typeof apiTokenScope>

export const outboundMcpToolView = z.object({
  name: z.string().min(1),
  title: z.string().min(1),
  scope: apiTokenScope,
  description: z.string(),
})
export type OutboundMcpToolView = z.infer<typeof outboundMcpToolView>

export const apiTokenView = z.object({
  id: z.string().regex(idShape.apiToken),
  name: z.string().min(1),
  description: z.string().nullable(),
  prefix: z.string().min(1),
  scope: apiTokenScope,
  ownerId: z.string().min(1),
  ownerName: z.string().min(1),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  active: z.boolean(),
})
export type ApiTokenView = z.infer<typeof apiTokenView>

export const createApiTokenRequest = z.object({
  name: z.string().trim().min(1, '令牌名称必填').max(80, '令牌名称最多 80 个字符'),
  description: z.string().trim().max(240, '用途说明最多 240 个字符').optional().default(''),
  scope: apiTokenScope.default('read'),
  expiresInDays: z.number().int().min(1).max(3650).nullable().optional().default(null),
})
export type CreateApiTokenRequest = z.infer<typeof createApiTokenRequest>

export const apiTokenCreatedView = z.object({
  token: apiTokenView,
  rawToken: z.string().min(1),
})
export type ApiTokenCreatedView = z.infer<typeof apiTokenCreatedView>

export const apiTokenListResponse = z.object({
  items: z.array(apiTokenView),
  endpointPath: z.string().min(1),
  tools: z.array(outboundMcpToolView),
})
export type ApiTokenListResponse = z.infer<typeof apiTokenListResponse>

// ---------------------------------------------------------------- 入站第三方 MCP 服务契约

export const mcpTransport = z.enum(['streamable_http', 'sse'])
export type McpTransport = z.infer<typeof mcpTransport>

export const mcpLane = z.enum(['chat', 'section'])
export type McpLane = z.infer<typeof mcpLane>

export const mcpAuthKind = z.enum(['none', 'bearer'])
export type McpAuthKind = z.infer<typeof mcpAuthKind>

export const mcpToolDescriptor = z.object({
  name: z.string().min(1),
  description: z.string().default(''),
  inputSchema: z.record(z.string(), z.unknown()).default({ type: 'object', properties: {} }),
})
export type McpToolDescriptor = z.infer<typeof mcpToolDescriptor>

export const mcpTestResultView = z.object({
  ok: z.boolean(),
  checkedAt: z.string(),
  latencyMs: z.number().int().nonnegative(),
  toolCount: z.number().int().nonnegative().optional(),
  tools: z.array(mcpToolDescriptor).optional(),
  error: z.string().optional(),
  serverName: z.string().optional(),
  serverVersion: z.string().optional(),
})
export type McpTestResultView = z.infer<typeof mcpTestResultView>

const uniqueLanesSchema = z
  .array(mcpLane)
  .min(1, '至少选择一个挂载车道')
  .max(2)
  .transform((arr) => [...new Set(arr)] as McpLane[])

export const mcpServerView = z.object({
  id: z.string().regex(idShape.mcpServer),
  name: z.string().min(1),
  transport: mcpTransport,
  url: z.string().min(1),
  authKind: mcpAuthKind,
  authHint: z.string().nullable(),
  hasSecret: z.boolean(),
  lanes: z.array(mcpLane).min(1),
  enabled: z.boolean(),
  tools: z.array(mcpToolDescriptor),
  toolsRefreshedAt: z.string().nullable(),
  lastTest: mcpTestResultView.nullable(),
  revision: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type McpServerView = z.infer<typeof mcpServerView>

export const mcpServerListResponse = z.object({
  items: z.array(mcpServerView),
})
export type McpServerListResponse = z.infer<typeof mcpServerListResponse>

export const createMcpServerRequest = z.object({
  name: z.string().trim().min(1, '服务名称必填').max(80, '服务名称最多 80 个字符'),
  transport: mcpTransport.default('streamable_http'),
  url: z.string().trim().min(1, '服务地址必填').max(2048, '服务地址过长'),
  authKind: mcpAuthKind.default('none'),
  authSecret: z.string().max(4096).optional().default(''),
  lanes: uniqueLanesSchema.default(['chat', 'section']),
  enabled: z.boolean().optional().default(true),
})
export type CreateMcpServerRequest = z.infer<typeof createMcpServerRequest>

export const updateMcpServerRequest = z.object({
  revision: z.number().int().positive(),
  name: z.string().trim().min(1, '服务名称必填').max(80, '服务名称最多 80 个字符').optional(),
  transport: mcpTransport.optional(),
  url: z.string().trim().min(1, '服务地址必填').max(2048, '服务地址过长').optional(),
  authKind: mcpAuthKind.optional(),
  authSecret: z.string().max(4096).optional(),
  lanes: uniqueLanesSchema.optional(),
  enabled: z.boolean().optional(),
})
export type UpdateMcpServerRequest = z.infer<typeof updateMcpServerRequest>

export const testMcpServerRequest = z.object({
  serverId: z.string().regex(idShape.mcpServer).optional(),
  transport: mcpTransport.default('streamable_http'),
  url: z.string().trim().min(1, '服务地址必填').max(2048, '服务地址过长'),
  authKind: mcpAuthKind.default('none'),
  authSecret: z.string().max(4096).optional().default(''),
})
export type TestMcpServerRequest = z.infer<typeof testMcpServerRequest>
