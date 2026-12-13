'use client'

import { promptCatalogResponse, type PromptCatalogResponse } from '@trend-suite/contracts'
import { apiRequest } from '@/features/lib/http'

export async function fetchPromptCatalog(): Promise<PromptCatalogResponse> {
  const data = await apiRequest<unknown>('/v1/ops/prompts')
  return promptCatalogResponse.parse(data)
}
