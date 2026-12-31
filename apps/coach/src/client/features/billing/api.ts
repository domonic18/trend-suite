import type { StudentBillingSummaryResponse } from '@trend-suite/contracts'
import { apiRequest } from '../../lib/api.js'

/** 问答额度摘要：账号菜单的余额行与对话栏的额度条共用。 */
export const fetchBillingSummary = (): Promise<StudentBillingSummaryResponse> =>
  apiRequest<StudentBillingSummaryResponse>('/billing/summary')
