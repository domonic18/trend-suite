'use client'

import {
  apiTokenCreatedView,
  apiTokenListResponse,
  mcpServerListResponse,
  mcpServerView,
  mcpTestResultView,
  type ApiTokenCreatedView,
  type ApiTokenListResponse,
  type CreateApiTokenRequest,
  type CreateMcpServerRequest,
  type McpServerView,
  type McpTestResultView,
  type TestMcpServerRequest,
  type UpdateMcpServerRequest,
} from '@trend-suite/contracts'
import { apiRequest } from '@/features/lib/http'

export async function listMcpServers(): Promise<McpServerView[]> {
  const data = await apiRequest<unknown>('/v1/ops/mcp-servers')
  return mcpServerListResponse.parse(data).items
}

export async function createMcpServer(
  input: CreateMcpServerRequest,
): Promise<McpServerView> {
  const data = await apiRequest<unknown>('/v1/ops/mcp-servers', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return mcpServerView.parse((data as { item: unknown }).item)
}

export async function updateMcpServer(
  id: string,
  input: UpdateMcpServerRequest,
): Promise<McpServerView> {
  const data = await apiRequest<unknown>(`/v1/ops/mcp-servers/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
  return mcpServerView.parse((data as { item: unknown }).item)
}

export async function deleteMcpServer(id: string): Promise<void> {
  await apiRequest<unknown>(`/v1/ops/mcp-servers/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export async function testMcpServer(
  input: TestMcpServerRequest,
): Promise<McpTestResultView> {
  const data = await apiRequest<unknown>('/v1/ops/mcp-servers/test', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return mcpTestResultView.parse((data as { result: unknown }).result)
}

export async function refreshMcpServer(id: string): Promise<McpServerView> {
  const data = await apiRequest<unknown>(`/v1/ops/mcp-servers/${encodeURIComponent(id)}/refresh`, {
    method: 'POST',
  })
  return mcpServerView.parse((data as { item: unknown }).item)
}

export async function listApiTokens(): Promise<ApiTokenListResponse> {
  const data = await apiRequest<unknown>('/v1/ops/api-tokens')
  return apiTokenListResponse.parse(data)
}

export async function createApiToken(
  input: CreateApiTokenRequest,
): Promise<ApiTokenCreatedView> {
  const data = await apiRequest<unknown>('/v1/ops/api-tokens', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return apiTokenCreatedView.parse(data)
}

export async function revokeApiToken(id: string): Promise<void> {
  await apiRequest<unknown>(`/v1/ops/api-tokens/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}
