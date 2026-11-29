'use client'

import {
  productionBoardResponse,
  type ProductionBoardView,
} from '@trend-suite/contracts'
import { apiRequest } from '@/features/lib/http'

/** 九步看板（节行 × 9 步格 + job 态），生产活跃时 3 秒轮询。 */
export async function getProductionBoard(courseId: string): Promise<ProductionBoardView> {
  const data = await apiRequest<unknown>(`/v1/admin/content/courses/${courseId}/production`)
  return productionBoardResponse.parse(data).board
}

