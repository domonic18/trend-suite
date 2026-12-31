import type { AccountListItem, UserRole } from '@trend-suite/contracts'

/**
 * 账号列表的纯逻辑（筛选 / 分页）：组件只负责渲染。
 * 账号状态与课程权限是两个维度——前者管账号本身（正常 / 已停用），
 * 后者只对学员有意义（非学员恒为已开通、不受门禁）。
 */

export type AccountStatusFilter = 'all' | 'active' | 'disabled'
export type CourseAccessFilter = 'all' | 'granted' | 'not_granted'
export type RoleFilter = 'all' | UserRole

export type AccountFilters = {
  status: AccountStatusFilter
  access: CourseAccessFilter
  role: RoleFilter
  query: string
}

export const ACCOUNTS_PAGE_SIZE = 20

export function matchesAccountFilters(item: AccountListItem, filters: AccountFilters): boolean {
  if (filters.status === 'disabled' && item.status !== 'disabled') return false
  if (filters.status === 'active' && item.status !== 'active') return false
  if (filters.access !== 'all') {
    if (item.role !== 'student') return false
    if (filters.access === 'granted' ? !item.courseAccess : item.courseAccess) return false
  }
  if (filters.role !== 'all' && item.role !== filters.role) return false
  const query = filters.query.trim().toLowerCase()
  if (query !== '') {
    const name = (item.displayName ?? '').toLowerCase()
    const phone = (item.phone ?? '').toLowerCase()
    if (
      !item.username.toLowerCase().includes(query) &&
      !name.includes(query) &&
      !phone.includes(query)
    ) {
      return false
    }
  }
  return true
}

export function filterAccounts(
  items: readonly AccountListItem[],
  filters: AccountFilters,
): AccountListItem[] {
  return items.filter((item) => matchesAccountFilters(item, filters))
}

/** 总页数（空列表按 1 页算，避免出现「1 / 0」）。 */
export function pageCountOf(total: number, pageSize: number = ACCOUNTS_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / pageSize))
}

export function clampPage(page: number, pageCount: number): number {
  return Math.min(Math.max(1, page), Math.max(1, pageCount))
}

export function pageSlice<T>(
  items: readonly T[],
  page: number,
  pageSize: number = ACCOUNTS_PAGE_SIZE,
): T[] {
  const start = (clampPage(page, pageCountOf(items.length, pageSize)) - 1) * pageSize
  return items.slice(start, start + pageSize)
}
