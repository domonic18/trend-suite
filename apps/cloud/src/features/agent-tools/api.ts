'use client'

import { toolCatalogResponse, type ToolCatalogResponse } from '@trend-suite/contracts'
import { apiRequest } from '@/features/lib/http'

export async function fetchToolCatalog(): Promise<ToolCatalogResponse> {
  const data = await apiRequest<unknown>('/v1/ops/tools')
  return toolCatalogResponse.parse(data)
}
