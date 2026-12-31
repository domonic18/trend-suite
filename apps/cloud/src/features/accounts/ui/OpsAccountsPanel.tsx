'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { isQuotaGrantRole } from '@trend-suite/contracts'
import type { AccountListItem, UserRole } from '@trend-suite/contracts'
import { Plus, RefreshCw, Users } from 'lucide-react'
import { ApiError } from '@/features/lib/http'
import { formatDateTime, formatNum } from '@/features/lib/format'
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
import { ACTIONS_CELL_CLASS, ACTIONS_HEAD_CLASS, DataCard, TableSkeleton } from '@/components/ops/data-card'
import { EmptyState, ErrorState, Notice } from '@/components/ops/feedback'
import { PageHeader } from '@/components/ops/page-header'
import { Pagination } from '@/components/ops/pagination'
import { RowActions, type RowActionItem } from '@/components/ops/row-actions'
import { StatusBadge } from '@/components/ops/status-badge'
import {
  SearchInput,
  SegmentedControl,
  Toolbar,
  ToolbarCount,
  ToolbarSpacer,
} from '@/components/ops/toolbar'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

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

function isPrivileged(role: UserRole): boolean {
  return role === 'operator' || role === 'admin'
}

export function OpsAccountsPanel() {
  const session = useSession()
  const actor = session.user

  const [items, setItems] = useState<AccountListItem[] | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const [statusFilter, setStatusFilter] = useState<AccountStatusFilter>('all')
  const [accessFilter, setAccessFilter] = useState<CourseAccessFilter>('all')
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)

  /** 正在开通课程权限的行 id（行级忙碌，不锁全表）。 */
  const [grantingId, setGrantingId] = useState<string | null>(null)

  const [createOpen, setCreateOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<AccountListItem | null>(null)
  const [passwordTarget, setPasswordTarget] = useState<AccountListItem | null>(null)
  const [quotaTarget, setQuotaTarget] = useState<AccountListItem | null>(null)
  const [pendingAction, setPendingAction] = useState<PendingAccountAction | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await listOpsAccounts()
      setItems(res.items)
      setListError(null)
    } catch (err) {
      setListError(err instanceof ApiError ? err.message : '账号列表加载失败')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const isAdmin = actor?.role === 'admin'
  const assignableRoles = useMemo(
    () => ROLE_ORDER.filter((role) => isAdmin || !isPrivileged(role)),
    [isAdmin],
  )

  function canManage(target: AccountListItem): boolean {
    if (!actor) return false
    return actor.role === 'admin' || !isPrivileged(target.role)
  }

  const visible = useMemo(
    () =>
      filterAccounts(items ?? [], {
        status: statusFilter,
        access: accessFilter,
        role: roleFilter,
        query,
      }),
    [items, statusFilter, accessFilter, roleFilter, query],
  )
  const pageCount = pageCountOf(visible.length)
  const currentPage = clampPage(page, pageCount)
  const rows = pageSlice(visible, currentPage)

  function feedback(message: string) {
    setActionError(null)
    setNotice(message)
  }

  async function grantAccess(item: AccountListItem) {
    setActionError(null)
    setGrantingId(item.id)
    try {
      await updateOpsAccount(item.id, { courseAccess: true })
      feedback(`已为「${item.username}」开通课程权限，学员重新检查即可看到课程`)
      await load()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '操作失败')
    } finally {
      setGrantingId(null)
    }
  }

  return (
    <section>
      <PageHeader
        title="账号管理"
        description="学员可自助注册（默认未开通课程权限），也可在此创建。「开通 / 取消开通」课程权限即刻生效；「停用」后该账号现有登录与设备令牌立即失效且无法再登录。口令只存哈希。"
        actions={
          <Button variant="outline" onClick={() => void load()}>
            <RefreshCw className="size-4" aria-hidden="true" />
            刷新
          </Button>
        }
      />

      {actionError ? (
        <Notice tone="error" onDismiss={() => setActionError(null)}>
          {actionError}
        </Notice>
      ) : null}
      {notice ? (
        <Notice tone="success" onDismiss={() => setNotice(null)}>
          {notice}
        </Notice>
      ) : null}
      {listError && items !== null ? (
        <Notice tone="error" onDismiss={() => setListError(null)}>
          {listError}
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
        <Select
          value={accessFilter}
          onValueChange={(v) => {
            setAccessFilter(v as CourseAccessFilter)
            setPage(1)
          }}
        >
          <SelectTrigger className="w-[148px] bg-bg" aria-label="按课程权限筛选">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">课程权限：全部</SelectItem>
            <SelectItem value="granted">已开通</SelectItem>
            <SelectItem value="not_granted">未开通</SelectItem>
          </SelectContent>
        </Select>
        <Select
          value={roleFilter}
          onValueChange={(v) => {
            setRoleFilter(v as RoleFilter)
            setPage(1)
          }}
        >
          <SelectTrigger className="w-[120px] bg-bg" aria-label="按角色筛选">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部角色</SelectItem>
            {ROLE_ORDER.map((role) => (
              <SelectItem key={role} value={role}>
                {ROLE_LABEL[role]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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
        <ToolbarCount>{items === null ? '' : `共 ${visible.length} 个账号`}</ToolbarCount>
        <Button
          onClick={() => {
            setActionError(null)
            setCreateOpen(true)
          }}
        >
          <Plus className="size-4" aria-hidden="true" />
          新建账号
        </Button>
      </Toolbar>

      {items === null ? (
        listError ? (
          <ErrorState title="账号列表加载失败" message={listError} onRetry={() => void load()} />
        ) : (
          <TableSkeleton rows={6} columns={7} />
        )
      ) : visible.length === 0 ? (
        <EmptyState
          icon={Users}
          title={items.length === 0 ? '还没有账号' : '没有匹配的账号'}
          description={items.length === 0 ? '点右上角「新建账号」创建第一个账号。' : '换个筛选条件或清空搜索词再试。'}
        />
      ) : (
        <DataCard>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>账号</TableHead>
                <TableHead>角色</TableHead>
                <TableHead>账号状态</TableHead>
                <TableHead>课程权限</TableHead>
                <TableHead className="text-right">剩余额度</TableHead>
                <TableHead className="text-right">累计消耗</TableHead>
                <TableHead>创建时间</TableHead>
                <TableHead className={ACTIONS_HEAD_CLASS}>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((item) => {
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
                return (
                  <TableRow key={item.id}>
                    <TableCell>
                      <span className="font-medium text-ink">{item.displayName ?? item.username}</span>
                      {item.displayName || item.phone ? (
                        <span className="block font-mono text-[12px] text-mut">
                          {[item.displayName ? item.username : null, item.phone].filter(Boolean).join(' · ')}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <StatusBadge dot={false}>{ROLE_LABEL[item.role]}</StatusBadge>
                    </TableCell>
                    <TableCell>
                      <StatusBadge tone={item.status === 'active' ? 'success' : 'danger'}>
                        {item.status === 'active' ? '正常' : '已停用'}
                      </StatusBadge>
                    </TableCell>
                    <TableCell>
                      {isStudent ? (
                        <StatusBadge tone={item.courseAccess ? 'success' : 'warn'}>
                          {item.courseAccess ? '已开通' : '未开通'}
                        </StatusBadge>
                      ) : (
                        <span className="text-mut">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {quotaEligible ? `${formatNum(item.balance)} 次` : <span className="text-mut">—</span>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {quotaEligible ? `${formatNum(item.consumed)} 次` : <span className="text-mut">—</span>}
                    </TableCell>
                    <TableCell className="text-mut">{formatDateTime(item.createdAt)}</TableCell>
                    <TableCell className={ACTIONS_CELL_CLASS}>
                      <RowActions
                        items={menu}
                        label={`更多操作 · ${item.username}`}
                        note={manageable ? undefined : '运营无权管理该角色的账号'}
                      >
                        {isStudent && item.status === 'active' && !item.courseAccess ? (
                          <Button
                            size="sm"
                            disabled={!manageable || grantingId === item.id}
                            onClick={() => void grantAccess(item)}
                          >
                            {grantingId === item.id ? '开通中…' : '开通'}
                          </Button>
                        ) : null}
                        {quotaEligible ? (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={!manageable}
                            onClick={() => setQuotaTarget(item)}
                          >
                            额度
                          </Button>
                        ) : null}
                      </RowActions>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
          <Pagination
            page={currentPage}
            pageCount={pageCount}
            total={visible.length}
            pageSize={ACCOUNTS_PAGE_SIZE}
            onPageChange={setPage}
          />
        </DataCard>
      )}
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
          void load()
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
          void load()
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
          void load()
        }}
      />

      <AccountConfirmDialog
        pending={pendingAction}
        onOpenChange={(open) => {
          if (!open) setPendingAction(null)
        }}
        onConfirmed={(message) => {
          feedback(message)
          void load()
        }}
        onFailed={(message) => {
          setNotice(null)
          setActionError(message)
        }}
      />
    </section>
  )
}
