'use client'

import { useMemo, useState } from 'react'
import { isQuotaGrantRole } from '@trend-suite/contracts'
import type { AccountListItem, UserRole } from '@trend-suite/contracts'
import { Plus, RefreshCw, Users } from 'lucide-react'
import { formatDateTime, formatNum } from '@/features/lib/format'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { usePendingAction } from '@/features/lib/usePendingAction'
import { useSession } from '../SessionProvider'
import { listOpsAccounts, updateOpsAccount } from '../api'
import {
  ACCOUNTS_PAGE_SIZE,
  clampPage,
  filterAccounts,
  pageCountOf,
  pageSlice,
  type AccountStatusFilter,
  type CourseAccessFilter,
  type RoleFilter,
} from '../account-filters'
import { AccountConfirmDialog, type PendingAccountAction } from './AccountConfirmDialog'
import { AccountCreateDialog, ROLE_LABEL } from './AccountCreateDialog'
import { AccountEditDialog } from './AccountEditDialog'
import { AccountPasswordDialog } from './AccountPasswordDialog'
import { AccountQuotaDialog } from './AccountQuotaDialog'
import { DataTable, type DataColumn } from '@/components/kit/data-table'
import { EmptyState, Notice } from '@/components/kit/feedback'
import { FilterSelect, type FilterOption } from '@/components/kit/filter-select'
import { PageHeader } from '@/components/kit/page-header'
import { Pagination } from '@/components/kit/pagination'
import { RowActions, type RowActionItem } from '@/components/kit/row-actions'
import { StatusBadge } from '@/components/kit/status-badge'
import { SearchInput, SegmentedControl, Toolbar, ToolbarCount, ToolbarSpacer } from '@/components/kit/toolbar'
import { Button } from '@/components/ui/button'

/**
 * 运营控制台 · 账号管理（运营台需求 A1–A4）：
 * 账号列表（账号状态 / 课程权限 / 角色筛选 + 搜索 + 分页）、新建、编辑资料、重置密码、
 * 学员课程权限开通 / 取消开通、停用 / 启用与额度发放（学员 / 管理员，quotaGrantRoles）。
 * 运营（operator）只能管理 producer / student，不能授予 operator / admin
 * （与建号接口同一防提权口径；服务端为准，这里同步收口）。
 */

const ROLE_ORDER: readonly UserRole[] = ['student', 'producer', 'operator', 'admin']

const STATUS_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: 'active', label: '正常' },
  { value: 'disabled', label: '已停用' },
] as const

const ACCESS_OPTIONS: readonly FilterOption<CourseAccessFilter>[] = [
  { value: 'all', label: '课程权限：全部' },
  { value: 'granted', label: '已开通' },
  { value: 'not_granted', label: '未开通' },
]

const ROLE_OPTIONS: readonly FilterOption<RoleFilter>[] = ROLE_ORDER.map((role) => ({
  value: role,
  label: ROLE_LABEL[role],
}))

function isPrivileged(role: UserRole): boolean {
  return role === 'operator' || role === 'admin'
}

async function loadAccounts(): Promise<AccountListItem[]> {
  return (await listOpsAccounts()).items
}

export function OpsAccountsPanel() {
  const session = useSession()
  const actor = session.user

  const resource = useAsyncResource(loadAccounts, [], { errorMessage: '账号列表加载失败' })
  const action = usePendingAction()
  const [notice, setNotice] = useState<string | null>(null)

  const [statusFilter, setStatusFilter] = useState<AccountStatusFilter>('all')
  const [accessFilter, setAccessFilter] = useState<CourseAccessFilter>('all')
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)

  const [createOpen, setCreateOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<AccountListItem | null>(null)
  const [passwordTarget, setPasswordTarget] = useState<AccountListItem | null>(null)
  const [quotaTarget, setQuotaTarget] = useState<AccountListItem | null>(null)
  const [pendingAction, setPendingAction] = useState<PendingAccountAction | null>(null)

  const items = resource.data ?? []
  const isAdmin = actor?.role === 'admin'
  const assignableRoles = useMemo(() => ROLE_ORDER.filter((role) => isAdmin || !isPrivileged(role)), [isAdmin])

  function canManage(target: AccountListItem): boolean {
    if (!actor) return false
    return actor.role === 'admin' || !isPrivileged(target.role)
  }

  const visible = filterAccounts(items, {
    status: statusFilter,
    access: accessFilter,
    role: roleFilter,
    query,
  })
  const pageCount = pageCountOf(visible.length)
  const currentPage = clampPage(page, pageCount)
  const rows = pageSlice(visible, currentPage)

  /** 动作成功：清掉错误提示，换成成功提示。 */
  function feedback(message: string) {
    action.clearError()
    setNotice(message)
  }

  function grantAccess(item: AccountListItem) {
    void action.run(
      `grant:${item.id}`,
      async () => {
        await updateOpsAccount(item.id, { courseAccess: true })
        feedback(`已为「${item.username}」开通课程权限，学员重新检查即可看到课程`)
        resource.reload()
      },
      { errorMessage: '操作失败' },
    )
  }

  const columns: DataColumn<AccountListItem>[] = [
    {
      key: 'account',
      header: '账号',
      cell: (item) => (
        <>
          <span className="font-medium text-ink">{item.displayName ?? item.username}</span>
          {item.displayName || item.phone ? (
            <span className="block font-mono text-[12px] text-mut">
              {[item.displayName ? item.username : null, item.phone].filter(Boolean).join(' · ')}
            </span>
          ) : null}
        </>
      ),
    },
    {
      key: 'role',
      header: '角色',
      cell: (item) => <StatusBadge dot={false}>{ROLE_LABEL[item.role]}</StatusBadge>,
    },
    {
      key: 'status',
      header: '账号状态',
      cell: (item) => (
        <StatusBadge tone={item.status === 'active' ? 'success' : 'danger'}>
          {item.status === 'active' ? '正常' : '已停用'}
        </StatusBadge>
      ),
    },
    {
      key: 'courseAccess',
      header: '课程权限',
      cell: (item) =>
        item.role === 'student' ? (
          <StatusBadge tone={item.courseAccess ? 'success' : 'warn'}>{item.courseAccess ? '已开通' : '未开通'}</StatusBadge>
        ) : (
          <span className="text-mut">—</span>
        ),
    },
    {
      key: 'balance',
      header: '剩余额度',
      align: 'right',
      className: 'tabular-nums',
      cell: (item) =>
        isQuotaGrantRole(item.role) ? `${formatNum(item.balance)} 次` : <span className="text-mut">—</span>,
    },
    {
      key: 'consumed',
      header: '累计消耗',
      align: 'right',
      className: 'tabular-nums',
      cell: (item) =>
        isQuotaGrantRole(item.role) ? `${formatNum(item.consumed)} 次` : <span className="text-mut">—</span>,
    },
    {
      key: 'createdAt',
      header: '创建时间',
      className: 'text-mut',
      cell: (item) => formatDateTime(item.createdAt),
    },
  ]

  return (
    <section>
      <PageHeader
        title="账号管理"
        description="学员可自助注册（默认未开通课程权限），也可在此创建。「开通 / 取消开通」课程权限即刻生效；「停用」后该账号现有登录与设备令牌立即失效且无法再登录。口令只存哈希。"
        actions={
          <Button variant="outline" onClick={resource.reload}>
            <RefreshCw className="size-4" aria-hidden="true" />
            刷新
          </Button>
        }
      />

      {action.error ? (
        <Notice tone="error" onDismiss={action.clearError}>
          {action.error}
        </Notice>
      ) : null}
      {notice ? (
        <Notice tone="success" onDismiss={() => setNotice(null)}>
          {notice}
        </Notice>
      ) : null}
      {resource.error && resource.data ? (
        <Notice tone="error" onDismiss={resource.clearError}>
          刷新失败：{resource.error}
        </Notice>
      ) : null}

      <Toolbar>
        <SegmentedControl
          options={STATUS_OPTIONS}
          value={statusFilter}
          onChange={(next) => {
            setStatusFilter(next)
            setPage(1)
          }}
          ariaLabel="按账号状态筛选"
        />
        <FilterSelect
          value={accessFilter}
          onChange={(next) => {
            if (next) setAccessFilter(next)
            setPage(1)
          }}
          options={ACCESS_OPTIONS}
          ariaLabel="按课程权限筛选"
          className="w-[148px] bg-bg"
        />
        <FilterSelect
          value={roleFilter}
          onChange={(next) => {
            if (next) setRoleFilter(next)
            setPage(1)
          }}
          options={[{ value: 'all', label: '全部角色' }, ...ROLE_OPTIONS]}
          ariaLabel="按角色筛选"
          className="w-[120px] bg-bg"
        />
        <SearchInput
          value={query}
          onChange={(next) => {
            setQuery(next)
            setPage(1)
          }}
          placeholder="搜索用户名 / 显示名 / 手机号"
          ariaLabel="搜索用户名、显示名或手机号"
        />
        <ToolbarSpacer />
        <ToolbarCount>{resource.data ? `共 ${visible.length} 个账号` : ''}</ToolbarCount>
        <Button
          onClick={() => {
            action.clearError()
            setCreateOpen(true)
          }}
        >
          <Plus className="size-4" aria-hidden="true" />
          新建账号
        </Button>
      </Toolbar>

      <DataTable
        rows={rows}
        columns={columns}
        getRowKey={(item) => item.id}
        loading={resource.loading}
        error={resource.data ? null : resource.error}
        onRetry={resource.reload}
        empty={
          <EmptyState
            icon={Users}
            title={items.length === 0 ? '还没有账号' : '没有匹配的账号'}
            description={items.length === 0 ? '点右上角「新建账号」创建第一个账号。' : '换个筛选条件或清空搜索词再试。'}
          />
        }
        footer={
          <Pagination
            page={currentPage}
            pageCount={pageCount}
            total={visible.length}
            pageSize={ACCOUNTS_PAGE_SIZE}
            onPageChange={setPage}
          />
        }
        actions={(item) => {
          const manageable = canManage(item)
          const self = actor !== null && actor.id === item.id
          const isStudent = item.role === 'student'
          const quotaEligible = isQuotaGrantRole(item.role)
          const menu: RowActionItem[] = [
            { label: '编辑资料', disabled: !manageable, onSelect: () => setEditTarget(item) },
            { label: '重置密码', disabled: !manageable, onSelect: () => setPasswordTarget(item) },
          ]
          if (!self) {
            const group: RowActionItem[] = []
            if (isStudent && item.status === 'active' && item.courseAccess) {
              group.push({
                label: '取消开通',
                destructive: true,
                disabled: !manageable,
                onSelect: () => setPendingAction({ item, kind: 'revoke' }),
              })
            }
            if (item.status === 'disabled') {
              group.push({
                label: '启用账号',
                disabled: !manageable,
                onSelect: () => setPendingAction({ item, kind: 'enable' }),
              })
            } else {
              group.push({
                label: '停用账号',
                destructive: true,
                disabled: !manageable,
                onSelect: () => setPendingAction({ item, kind: 'disable' }),
              })
            }
            if (group[0]) group[0].separatorBefore = true
            menu.push(...group)
          }
          const granting = action.isPending(`grant:${item.id}`)
          return (
            <RowActions
              items={menu}
              label={`更多操作 · ${item.username}`}
              note={manageable ? undefined : '运营无权管理该角色的账号'}
            >
              {isStudent && item.status === 'active' && !item.courseAccess ? (
                <Button size="sm" disabled={!manageable || granting} onClick={() => grantAccess(item)}>
                  {granting ? '开通中…' : '开通'}
                </Button>
              ) : null}
              {quotaEligible ? (
                <Button variant="outline" size="sm" disabled={!manageable} onClick={() => setQuotaTarget(item)}>
                  额度
                </Button>
              ) : null}
            </RowActions>
          )
        }}
      />
      <p className="mt-3 text-xs leading-relaxed text-faint">
        「账号状态」管账号本身（停用即吊销现有登录与设备令牌）；「课程权限」只对学员有意义，非学员恒为已开通、不受门禁。
        学员额度通过「额度」弹窗发放（单次最多 100000 次，同一提交幂等不重复入账）；管理员账号同样可发放，供内部用学员端验证；
        运营只能管理教师与学员账号。
      </p>

      <AccountCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        assignableRoles={assignableRoles}
        onCreated={(message) => {
          feedback(message)
          resource.reload()
        }}
      />

      <AccountEditDialog
        account={editTarget}
        onOpenChange={(open) => {
          if (!open) setEditTarget(null)
        }}
        assignableRoles={assignableRoles}
        isSelf={editTarget !== null && actor !== null && editTarget.id === actor.id}
        onSaved={(message) => {
          feedback(message)
          resource.reload()
        }}
      />

      <AccountPasswordDialog
        account={passwordTarget}
        onOpenChange={(open) => {
          if (!open) setPasswordTarget(null)
        }}
        onDone={feedback}
      />

      <AccountQuotaDialog
        account={quotaTarget}
        onOpenChange={(open) => {
          if (!open) setQuotaTarget(null)
        }}
        onGranted={(message) => {
          feedback(message)
          resource.reload()
        }}
      />

      <AccountConfirmDialog
        pending={pendingAction}
        onOpenChange={(open) => {
          if (!open) setPendingAction(null)
        }}
        onConfirmed={(message) => {
          feedback(message)
          resource.reload()
        }}
        onFailed={(message) => {
          setNotice(null)
          action.setError(message)
        }}
      />
    </section>
  )
}
