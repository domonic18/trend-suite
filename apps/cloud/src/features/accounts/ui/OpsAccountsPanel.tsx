'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { isQuotaGrantRole } from '@trend-suite/contracts'
import type {
  AccountListItem,
  AccountQuotaDetailResponse,
  QuotaLedgerEntryView,
  UpdateAccountRequest,
  UserRole,
} from '@trend-suite/contracts'
import { Plus, RefreshCw, Search } from 'lucide-react'
import { ApiError } from '@/features/lib/http'
import { formatDateTime, formatNum } from '@/features/lib/format'
import { useSession } from '../SessionProvider'
import {
  createOpsAccount,
  getOpsAccountQuota,
  grantOpsQuota,
  listOpsAccounts,
  resetOpsAccountPassword,
  updateOpsAccount,
} from '../api'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

/**
 * 运营控制台 · 账号管理（运营台需求 A1–A4）：
 * 账号列表（状态/角色筛选 + 搜索）、新建、编辑（显示名/角色）、重置密码、
 * 学员课程权限开通/取消开通、停用/启用与额度发放（学员 / 管理员，quotaGrantRoles）。
 * 运营（operator）只能管理 producer/student，不能授予 operator/admin
 * （与建号接口同一防提权口径；服务端为准，这里同步收口）。
 */

const ROLE_ORDER: readonly UserRole[] = ['student', 'producer', 'operator', 'admin']

const ROLE_LABEL: Record<UserRole, string> = {
  student: '学员',
  producer: '教师',
  operator: '运营',
  admin: '管理员',
}

const STATUS_LABEL: Record<AccountListItem['status'], string> = {
  active: '正常',
  disabled: '已停用',
}

const PHONE_RE = /^1[3-9]\d{9}$/

/** 状态标签：学员按课程权限显示已开通/未开通，停用优先；其他角色显示正常/已停用。 */
function statusLabel(item: AccountListItem): string {
  if (item.status !== 'active') return STATUS_LABEL.disabled
  if (item.courseAccess) return item.role === 'student' ? '已开通' : STATUS_LABEL.active
  return '未开通'
}

const LEDGER_REASON: Record<string, string> = {
  ops_grant: '运营发放',
  signup_grant: '注册赠送',
  student_qa: '问答消耗',
}

type StatusFilter = 'all' | 'normal' | 'not_granted' | 'disabled'
type RoleFilter = 'all' | UserRole

const STATUS_FILTERS: ReadonlyArray<[StatusFilter, string]> = [
  ['all', '全部'],
  ['normal', '正常'],
  ['not_granted', '未开通'],
  ['disabled', '已停用'],
]

function matchesStatusFilter(item: AccountListItem, filter: StatusFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'disabled') return item.status === 'disabled'
  if (item.status !== 'active') return false
  return filter === 'normal' ? item.courseAccess : !item.courseAccess
}

/** 需要确认弹窗的行内操作：取消开通（课程权限）、停用 / 启用（账号状态）。 */
type PendingAction = { item: AccountListItem; kind: 'revoke' | 'disable' | 'enable' }

function isPrivileged(role: UserRole): boolean {
  return role === 'operator' || role === 'admin'
}

function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ui-${crypto.randomUUID()}`
  }
  return `ui-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function OpsAccountsPanel() {
  const session = useSession()
  const actor = session.user

  const [items, setItems] = useState<AccountListItem[] | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all')
  const [query, setQuery] = useState('')

  const [busy, setBusy] = useState<string | null>(null)

  // 新建账号
  const [createForm, setCreateForm] = useState<{
    username: string
    displayName: string
    role: UserRole
    password: string
    phone: string
  } | null>(null)
  const [createError, setCreateError] = useState<string | null>(null)

  // 编辑账号
  const [editTarget, setEditTarget] = useState<AccountListItem | null>(null)
  const [editName, setEditName] = useState('')
  const [editRole, setEditRole] = useState<UserRole>('student')
  const [editPhone, setEditPhone] = useState('')
  const [editError, setEditError] = useState<string | null>(null)

  // 重置密码
  const [passwordTarget, setPasswordTarget] = useState<AccountListItem | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const [passwordError, setPasswordError] = useState<string | null>(null)

  // 额度发放
  const [quotaTarget, setQuotaTarget] = useState<AccountListItem | null>(null)
  const [quotaDetail, setQuotaDetail] = useState<AccountQuotaDetailResponse | null>(null)
  const [quotaLoadError, setQuotaLoadError] = useState<string | null>(null)
  const [grantDelta, setGrantDelta] = useState('')
  const [grantNote, setGrantNote] = useState('')
  const [grantKey, setGrantKey] = useState('')
  const [grantError, setGrantError] = useState<string | null>(null)

  // 取消开通 / 停用 / 启用确认
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)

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

  const visible = useMemo(() => {
    if (!items) return []
    const q = query.trim().toLowerCase()
    return items.filter((item) => {
      if (!matchesStatusFilter(item, statusFilter)) return false
      if (roleFilter !== 'all' && item.role !== roleFilter) return false
      if (q) {
        const name = (item.displayName ?? '').toLowerCase()
        const phone = (item.phone ?? '').toLowerCase()
        if (
          !item.username.toLowerCase().includes(q) &&
          !name.includes(q) &&
          !phone.includes(q)
        ) {
          return false
        }
      }
      return true
    })
  }, [items, statusFilter, roleFilter, query])

  function resetFeedback() {
    setActionError(null)
    setNotice(null)
  }

  // ---------------------------------------------------------------- 新建

  function openCreate() {
    resetFeedback()
    setCreateError(null)
    setCreateForm({ username: '', displayName: '', role: 'producer', password: '', phone: '' })
  }

  async function submitCreate() {
    if (!createForm) return
    setCreateError(null)
    const username = createForm.username.trim()
    const displayName = createForm.displayName.trim()
    const phone = createForm.role === 'student' ? createForm.phone.trim() : ''
    if (username.length < 3) {
      setCreateError('用户名至少 3 个字符')
      return
    }
    if (createForm.password.length < 8) {
      setCreateError('初始口令至少 8 个字符')
      return
    }
    if (phone !== '' && !PHONE_RE.test(phone)) {
      setCreateError('手机号格式不正确（11 位大陆手机号）')
      return
    }
    setBusy('create')
    try {
      await createOpsAccount({
        username,
        password: createForm.password,
        role: createForm.role,
        ...(displayName ? { displayName } : {}),
        ...(phone ? { phone } : {}),
      })
      setCreateForm(null)
      setNotice(`已创建账号「${username}」`)
      await load()
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : '创建账号失败')
    } finally {
      setBusy(null)
    }
  }

  // ---------------------------------------------------------------- 编辑

  function openEdit(item: AccountListItem) {
    resetFeedback()
    setEditError(null)
    setEditTarget(item)
    setEditName(item.displayName ?? '')
    setEditRole(item.role)
    setEditPhone(item.phone ?? '')
  }

  async function submitEdit() {
    if (!editTarget) return
    setEditError(null)
    const trimmed = editName.trim()
    const nextName = trimmed === '' ? null : trimmed
    const phoneTrimmed = editPhone.trim()
    const nextPhone = phoneTrimmed === '' ? null : phoneTrimmed
    if (nextPhone !== null && !PHONE_RE.test(nextPhone)) {
      setEditError('手机号格式不正确（11 位大陆手机号）')
      return
    }
    const patch: UpdateAccountRequest = {}
    if (nextName !== editTarget.displayName) patch.displayName = nextName
    if (editRole !== editTarget.role) patch.role = editRole
    if (editRole === 'student' && nextPhone !== editTarget.phone) patch.phone = nextPhone
    if (
      patch.displayName === undefined &&
      patch.role === undefined &&
      patch.phone === undefined
    ) {
      setEditError('没有需要保存的修改')
      return
    }
    setBusy('edit')
    try {
      await updateOpsAccount(editTarget.id, patch)
      setNotice(`已更新账号「${editTarget.username}」`)
      setEditTarget(null)
      await load()
    } catch (err) {
      setEditError(err instanceof ApiError ? err.message : '保存失败')
    } finally {
      setBusy(null)
    }
  }

  // ---------------------------------------------------------------- 重置密码

  function openPassword(item: AccountListItem) {
    resetFeedback()
    setPasswordError(null)
    setNewPassword('')
    setPasswordTarget(item)
  }

  async function submitPassword() {
    if (!passwordTarget) return
    setPasswordError(null)
    if (newPassword.length < 8) {
      setPasswordError('新口令至少 8 个字符')
      return
    }
    setBusy('password')
    try {
      await resetOpsAccountPassword(passwordTarget.id, newPassword)
      setNotice(`已重置「${passwordTarget.username}」的口令，该账号现有登录已失效`)
      setPasswordTarget(null)
      setNewPassword('')
    } catch (err) {
      setPasswordError(err instanceof ApiError ? err.message : '重置密码失败')
    } finally {
      setBusy(null)
    }
  }

  // ---------------------------------------------------------------- 额度

  const loadQuota = useCallback(async (userId: string) => {
    try {
      const detail = await getOpsAccountQuota(userId)
      setQuotaDetail(detail)
      setQuotaLoadError(null)
    } catch (err) {
      setQuotaDetail(null)
      setQuotaLoadError(err instanceof ApiError ? err.message : '额度信息加载失败')
    }
  }, [])

  function openQuota(item: AccountListItem) {
    resetFeedback()
    setGrantError(null)
    setQuotaLoadError(null)
    setQuotaDetail(null)
    setGrantDelta('')
    setGrantNote('')
    setGrantKey(newIdempotencyKey())
    setQuotaTarget(item)
    void loadQuota(item.id)
  }

  async function submitGrant() {
    if (!quotaTarget) return
    setGrantError(null)
    const delta = Number(grantDelta)
    if (!Number.isInteger(delta) || delta < 1 || delta > 100000) {
      setGrantError('发放次数须为 1–100000 的整数')
      return
    }
    const note = grantNote.trim()
    setBusy('grant')
    try {
      const res = await grantOpsQuota(quotaTarget.id, {
        delta,
        ...(note ? { note } : {}),
        idempotencyKey: grantKey,
      })
      setNotice(
        `已向「${quotaTarget.username}」发放 ${formatNum(delta)} 次额度，当前余额 ${formatNum(res.balance)} 次`,
      )
      setGrantDelta('')
      setGrantNote('')
      setGrantKey(newIdempotencyKey())
      await Promise.all([loadQuota(quotaTarget.id), load()])
    } catch (err) {
      setGrantError(err instanceof ApiError ? err.message : '发放额度失败')
    } finally {
      setBusy(null)
    }
  }

  // ---------------------------------------------------------------- 开通课程权限 / 停用 / 启用

  async function grantAccess(item: AccountListItem) {
    resetFeedback()
    setBusy('access')
    try {
      await updateOpsAccount(item.id, { courseAccess: true })
      setNotice(`已为「${item.username}」开通课程权限`)
      await load()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '操作失败')
    } finally {
      setBusy(null)
    }
  }

  async function submitPendingAction() {
    if (!pendingAction) return
    const { item, kind } = pendingAction
    setBusy('toggle')
    try {
      if (kind === 'revoke') {
        await updateOpsAccount(item.id, { courseAccess: false })
        setNotice(`已取消「${item.username}」的课程权限，其学习请求将立即被拒绝`)
      } else if (kind === 'disable') {
        await updateOpsAccount(item.id, { status: 'disabled' })
        setNotice(`已停用账号「${item.username}」，其现有登录与设备令牌已失效`)
      } else {
        await updateOpsAccount(item.id, { status: 'active' })
        setNotice(`已启用账号「${item.username}」`)
      }
      setPendingAction(null)
      await load()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '操作失败')
      setPendingAction(null)
    } finally {
      setBusy(null)
    }
  }

  const editSelf = editTarget !== null && actor !== null && editTarget.id === actor.id
  const editRoleOptions = assignableRoles.includes(editRole)
    ? assignableRoles
    : [editRole, ...assignableRoles]

  return (
    <section>
      <header className="settings-head">
        <div>
          <div className="obs-title-row">
            <h1>账号管理</h1>
          </div>
          <p className="catalog-subtitle">
            学员账号可自助注册（默认未开通），也可在此创建；「开通 / 取消开通」课程权限即刻生效（不吊销登录态）；
            「停用」后该账号现有登录与设备令牌立即失效且无法登录；口令只存哈希。
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()}>
          <RefreshCw className="size-3.5" aria-hidden="true" />
          刷新
        </Button>
      </header>

      {listError ? (
        <Alert variant="destructive" className="mb-3.5">
          <AlertDescription>{listError}</AlertDescription>
        </Alert>
      ) : null}
      {actionError ? (
        <Alert variant="destructive" className="mb-3.5">
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      ) : null}
      {notice ? (
        <Alert className="mb-3.5 border-transparent bg-success-soft text-success">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}

      <div className="acc-toolbar">
        <div className="acc-seg" role="group" aria-label="按账号状态筛选">
          {STATUS_FILTERS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={statusFilter === value ? 'on' : ''}
              aria-pressed={statusFilter === value}
              onClick={() => setStatusFilter(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="catalog-search acc-search">
          <Search className="catalog-search-ico size-4" aria-hidden="true" />
          <Input
            className="pl-9"
            placeholder="搜索用户名 / 显示名 / 手机号"
            aria-label="搜索用户名、显示名或手机号"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <Select value={roleFilter} onValueChange={(v) => setRoleFilter(v as RoleFilter)}>
          <SelectTrigger className="w-[136px]" aria-label="按角色筛选">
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
        <span className="acc-count">
          {items === null ? '' : `共 ${visible.length} 个账号`}
        </span>
        <Button onClick={openCreate}>
          <Plus className="size-4" aria-hidden="true" />
          新建账号
        </Button>
      </div>

      {items === null ? (
        <div className="grid gap-2">
          <Skeleton className="h-10 w-full rounded-lg" />
          <Skeleton className="h-10 w-full rounded-lg" />
          <Skeleton className="h-10 w-full rounded-lg" />
        </div>
      ) : visible.length === 0 ? (
        <div className="settings-empty">
          <h4>{items.length === 0 ? '还没有账号' : '没有匹配的账号'}</h4>
        </div>
      ) : (
        <div className="acc-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>用户名</TableHead>
                <TableHead>显示名</TableHead>
                <TableHead>手机号</TableHead>
                <TableHead>角色</TableHead>
                <TableHead>状态</TableHead>
                <TableHead className="text-right">剩余额度</TableHead>
                <TableHead className="text-right">累计消耗</TableHead>
                <TableHead>创建时间</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((item) => {
                const manageable = canManage(item)
                const self = actor !== null && actor.id === item.id
                const isStudent = item.role === 'student'
                const quotaEligible = isQuotaGrantRole(item.role)
                const denyTitle = manageable ? undefined : '运营无权管理该角色的账号'
                return (
                  <TableRow key={item.id}>
                    <TableCell className="font-mono text-[12.5px]">{item.username}</TableCell>
                    <TableCell>{item.displayName ?? '—'}</TableCell>
                    <TableCell className="font-mono text-[12.5px]">{item.phone ?? '—'}</TableCell>
                    <TableCell>
                      <span className={`acc-role ${item.role}`}>{ROLE_LABEL[item.role]}</span>
                    </TableCell>
                    <TableCell>
                      <span className={`tag ${item.status === 'active' ? 'ok' : 'gray'}`}>
                        {statusLabel(item)}
                      </span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {quotaEligible ? `${formatNum(item.balance)} 次` : '—'}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {quotaEligible ? `${formatNum(item.consumed)} 次` : '—'}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-mut">
                      {formatDateTime(item.createdAt)}
                    </TableCell>
                    <TableCell>
                      <div className="acc-actions">
                        {quotaEligible ? (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={!manageable}
                            title={manageable ? '查看流水并发放额度' : denyTitle}
                            onClick={() => openQuota(item)}
                          >
                            额度
                          </Button>
                        ) : null}
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={!manageable}
                          title={manageable ? '重置口令并吊销该账号现有登录' : denyTitle}
                          onClick={() => openPassword(item)}
                        >
                          重置密码
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={!manageable}
                          title={manageable ? '编辑显示名与角色' : denyTitle}
                          onClick={() => openEdit(item)}
                        >
                          编辑
                        </Button>
                        {self ? null : (
                          <>
                            {isStudent && item.status === 'active' ? (
                              item.courseAccess ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="text-destructive hover:text-destructive"
                                  disabled={!manageable}
                                  title={
                                    manageable
                                      ? '取消该学员的课程权限（不吊销登录态）'
                                      : denyTitle
                                  }
                                  onClick={() => {
                                    resetFeedback()
                                    setPendingAction({ item, kind: 'revoke' })
                                  }}
                                >
                                  取消开通
                                </Button>
                              ) : (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={!manageable || busy === 'access'}
                                  title={manageable ? '为该学员开通课程权限' : denyTitle}
                                  onClick={() => void grantAccess(item)}
                                >
                                  开通
                                </Button>
                              )
                            ) : null}
                            {item.status === 'disabled' ? (
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={!manageable}
                                title={manageable ? '启用该账号' : denyTitle}
                                onClick={() => {
                                  resetFeedback()
                                  setPendingAction({ item, kind: 'enable' })
                                }}
                              >
                                启用
                              </Button>
                            ) : (
                              <Button
                                variant="outline"
                                size="sm"
                                className="text-destructive hover:text-destructive"
                                disabled={!manageable}
                                title={
                                  manageable
                                    ? '停用该账号并吊销现有登录'
                                    : denyTitle
                                }
                                onClick={() => {
                                  resetFeedback()
                                  setPendingAction({ item, kind: 'disable' })
                                }}
                              >
                                停用
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <p className="settings-note">
        学员账号可登记手机号，按手机号或用户名搜索后「开通 / 取消开通」课程权限（取消开通不吊销登录态，学员端回到未开通提示）；
        「停用 / 启用」管理账号本身（停用即吊销现有登录与设备令牌）；
        学员额度通过「额度」弹窗发放（单次最多 100000 次，同一提交幂等不重复入账）；管理员账号同样可发放，
        供内部用学员端验证；producer 账号创建后即可登录生产工作台。
      </p>

      {/* ============ 新建账号 ============ */}
      <Dialog
        open={createForm !== null}
        onOpenChange={(open) => {
          if (!open && busy !== 'create') {
            setCreateForm(null)
            setCreateError(null)
          }
        }}
      >
        <DialogContent className="sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle>新建账号</DialogTitle>
            <DialogDescription>
              学员账号在此创建（默认未开通课程权限，可登记手机号便于检索）；producer / operator / admin 账号亦在此创建。
            </DialogDescription>
          </DialogHeader>
          {createForm ? (
            <form
              className="grid"
              onSubmit={(event) => {
                event.preventDefault()
                void submitCreate()
              }}
            >
              <div className="px-4 pt-3 pb-1">
                {createError ? (
                  <Alert variant="destructive" className="mb-3.5">
                    <AlertDescription>{createError}</AlertDescription>
                  </Alert>
                ) : null}
                <div className="mb-3.5 grid gap-1.5">
                  <Label htmlFor="acc-new-username">用户名</Label>
                  <Input
                    id="acc-new-username"
                    value={createForm.username}
                    onChange={(e) => setCreateForm({ ...createForm, username: e.target.value })}
                    autoComplete="off"
                    autoCapitalize="none"
                    minLength={3}
                    maxLength={64}
                    required
                  />
                </div>
                <div className="mb-3.5 grid gap-1.5">
                  <Label htmlFor="acc-new-display">显示名（可选）</Label>
                  <Input
                    id="acc-new-display"
                    value={createForm.displayName}
                    onChange={(e) => setCreateForm({ ...createForm, displayName: e.target.value })}
                    maxLength={64}
                  />
                </div>
                <div className="mb-3.5 grid gap-1.5">
                  <Label htmlFor="acc-new-role">角色</Label>
                  <Select
                    value={createForm.role}
                    onValueChange={(v) => setCreateForm({ ...createForm, role: v as UserRole })}
                  >
                    <SelectTrigger id="acc-new-role" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {assignableRoles.map((role) => (
                        <SelectItem key={role} value={role}>
                          {ROLE_LABEL[role]}（{role}）
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {createForm.role === 'student' ? (
                  <div className="mb-3.5 grid gap-1.5">
                    <Label htmlFor="acc-new-phone">手机号（可选）</Label>
                    <Input
                      id="acc-new-phone"
                      type="tel"
                      inputMode="numeric"
                      value={createForm.phone}
                      onChange={(e) => setCreateForm({ ...createForm, phone: e.target.value })}
                      maxLength={11}
                      placeholder="11 位手机号，便于按手机号检索授权"
                      autoComplete="off"
                    />
                  </div>
                ) : null}
                <div className="mb-3.5 grid gap-1.5">
                  <Label htmlFor="acc-new-password">初始口令</Label>
                  <Input
                    id="acc-new-password"
                    type="password"
                    value={createForm.password}
                    onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={256}
                    required
                  />
                  <span className="text-[11.5px] text-mut">至少 8 个字符</span>
                </div>
              </div>
              <DialogFooter className="gap-2 border-t border-line px-4 py-3 sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy === 'create'}
                  onClick={() => {
                    setCreateForm(null)
                    setCreateError(null)
                  }}
                >
                  取消
                </Button>
                <Button type="submit" disabled={busy === 'create'}>
                  {busy === 'create' ? '创建中…' : '创建'}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* ============ 编辑账号 ============ */}
      <Dialog
        open={editTarget !== null}
        onOpenChange={(open) => {
          if (!open && busy !== 'edit') {
            setEditTarget(null)
            setEditError(null)
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>编辑账号「{editTarget?.username}」</DialogTitle>
            <DialogDescription>修改显示名、角色或（学员）手机号；开通课程权限 / 停用请用行内操作。</DialogDescription>
          </DialogHeader>
          {editTarget ? (
            <form
              className="grid"
              onSubmit={(event) => {
                event.preventDefault()
                void submitEdit()
              }}
            >
              <div className="px-4 pt-3 pb-1">
                {editError ? (
                  <Alert variant="destructive" className="mb-3.5">
                    <AlertDescription>{editError}</AlertDescription>
                  </Alert>
                ) : null}
                <div className="mb-3.5 grid gap-1.5">
                  <Label htmlFor="acc-edit-display">显示名</Label>
                  <Input
                    id="acc-edit-display"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    maxLength={64}
                    placeholder="留空表示清除显示名"
                  />
                </div>
                <div className="mb-3.5 grid gap-1.5">
                  <Label htmlFor="acc-edit-role">角色</Label>
                  <Select
                    value={editRole}
                    onValueChange={(v) => setEditRole(v as UserRole)}
                    disabled={editSelf}
                  >
                    <SelectTrigger id="acc-edit-role" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {editRoleOptions.map((role) => (
                        <SelectItem key={role} value={role}>
                          {ROLE_LABEL[role]}（{role}）
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {editSelf ? (
                    <span className="text-[11.5px] text-mut">不能修改自己的角色</span>
                  ) : null}
                </div>
                {editRole === 'student' ? (
                  <div className="mb-3.5 grid gap-1.5">
                    <Label htmlFor="acc-edit-phone">手机号</Label>
                    <Input
                      id="acc-edit-phone"
                      type="tel"
                      inputMode="numeric"
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      maxLength={11}
                      placeholder="留空表示清除手机号"
                      autoComplete="off"
                    />
                  </div>
                ) : null}
              </div>
              <DialogFooter className="gap-2 border-t border-line px-4 py-3 sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy === 'edit'}
                  onClick={() => {
                    setEditTarget(null)
                    setEditError(null)
                  }}
                >
                  取消
                </Button>
                <Button type="submit" disabled={busy === 'edit'}>
                  {busy === 'edit' ? '保存中…' : '保存'}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* ============ 重置密码 ============ */}
      <Dialog
        open={passwordTarget !== null}
        onOpenChange={(open) => {
          if (!open && busy !== 'password') {
            setPasswordTarget(null)
            setPasswordError(null)
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>重置「{passwordTarget?.username}」的密码</DialogTitle>
            <DialogDescription>
              保存后旧口令立即失效，该账号现有登录与设备令牌全部吊销，需用新口令重新登录。
            </DialogDescription>
          </DialogHeader>
          {passwordTarget ? (
            <form
              className="grid"
              onSubmit={(event) => {
                event.preventDefault()
                void submitPassword()
              }}
            >
              <div className="px-4 pt-3 pb-1">
                {passwordError ? (
                  <Alert variant="destructive" className="mb-3.5">
                    <AlertDescription>{passwordError}</AlertDescription>
                  </Alert>
                ) : null}
                <div className="mb-3.5 grid gap-1.5">
                  <Label htmlFor="acc-reset-password">新口令</Label>
                  <Input
                    id="acc-reset-password"
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={256}
                    required
                  />
                  <span className="text-[11.5px] text-mut">至少 8 个字符</span>
                </div>
              </div>
              <DialogFooter className="gap-2 border-t border-line px-4 py-3 sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy === 'password'}
                  onClick={() => {
                    setPasswordTarget(null)
                    setPasswordError(null)
                    setNewPassword('')
                  }}
                >
                  取消
                </Button>
                <Button type="submit" disabled={busy === 'password'}>
                  {busy === 'password' ? '重置中…' : '重置密码'}
                </Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* ============ 额度发放 ============ */}
      <Dialog
        open={quotaTarget !== null}
        onOpenChange={(open) => {
          if (!open && busy !== 'grant') {
            setQuotaTarget(null)
            setQuotaDetail(null)
            setQuotaLoadError(null)
            setGrantError(null)
          }
        }}
      >
        <DialogContent className="sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle>额度 · {quotaTarget?.displayName ?? quotaTarget?.username}</DialogTitle>
            <DialogDescription>发放问答额度并查看最近流水；同一提交幂等不重复入账。</DialogDescription>
          </DialogHeader>
          {quotaTarget ? (
            <div className="px-4 pt-3 pb-1">
              {quotaLoadError ? (
                <Alert variant="destructive" className="mb-3.5">
                  <AlertDescription>{quotaLoadError}</AlertDescription>
                </Alert>
              ) : null}
              <div className="acc-quota-summary">
                <div>
                  <span className="text-[11.5px] text-mut">剩余额度</span>
                  <b className="tabular-nums">
                    {quotaDetail ? `${formatNum(quotaDetail.balance)} 次` : '…'}
                  </b>
                </div>
                <div>
                  <span className="text-[11.5px] text-mut">累计消耗</span>
                  <b className="tabular-nums">
                    {quotaDetail ? `${formatNum(quotaDetail.consumed)} 次` : '…'}
                  </b>
                </div>
              </div>
              <form
                className="grid gap-3"
                onSubmit={(event) => {
                  event.preventDefault()
                  void submitGrant()
                }}
              >
                {grantError ? (
                  <Alert variant="destructive">
                    <AlertDescription>{grantError}</AlertDescription>
                  </Alert>
                ) : null}
                <div className="grid gap-3 sm:grid-cols-[minmax(0,160px)_minmax(0,1fr)]">
                  <div className="grid gap-1.5">
                    <Label htmlFor="acc-grant-delta">发放次数</Label>
                    <Input
                      id="acc-grant-delta"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={100000}
                      step={1}
                      value={grantDelta}
                      onChange={(e) => setGrantDelta(e.target.value)}
                      placeholder="如 100"
                      required
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="acc-grant-note">备注（可选）</Label>
                    <Input
                      id="acc-grant-note"
                      value={grantNote}
                      onChange={(e) => setGrantNote(e.target.value)}
                      maxLength={120}
                      placeholder="记录在流水摘要中"
                    />
                  </div>
                </div>
                <div>
                  <Button type="submit" size="sm" disabled={busy === 'grant' || quotaDetail === null}>
                    {busy === 'grant' ? '发放中…' : '发放额度'}
                  </Button>
                </div>
              </form>
              <div className="acc-ledger">
                <h4>最近流水</h4>
                {!quotaDetail ? (
                  quotaLoadError ? null : <p className="pub-empty">额度信息加载中…</p>
                ) : quotaDetail.ledger.length === 0 ? (
                  <p className="pub-empty">还没有额度流水</p>
                ) : (
                  <div className="pub-records">
                    {quotaDetail.ledger.map((entry: QuotaLedgerEntryView) => (
                      <div key={entry.id} className="pub-record">
                        <span>
                          <b className={entry.delta < 0 ? 'acc-delta-minus' : 'acc-delta-plus'}>
                            {entry.delta > 0 ? `+${formatNum(entry.delta)}` : formatNum(entry.delta)}
                          </b>{' '}
                          {LEDGER_REASON[entry.reason] ?? entry.reason}
                          {entry.summary ? (
                            <span className="text-mut"> · {entry.summary}</span>
                          ) : null}
                        </span>
                        <span className="side">{formatDateTime(entry.createdAt)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}
          <DialogFooter className="gap-2 border-t border-line px-4 py-3 sm:justify-end">
            <Button
              variant="outline"
              disabled={busy === 'grant'}
              onClick={() => {
                setQuotaTarget(null)
                setQuotaDetail(null)
                setQuotaLoadError(null)
                setGrantError(null)
              }}
            >
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ============ 取消开通 / 停用 / 启用确认 ============ */}
      <AlertDialog
        open={pendingAction !== null}
        onOpenChange={(open) => {
          if (!open && busy !== 'toggle') setPendingAction(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingAction?.kind === 'revoke'
                ? `取消学员「${pendingAction?.item.username}」的课程权限？`
                : pendingAction?.kind === 'disable'
                  ? `停用账号「${pendingAction?.item.username}」？`
                  : `启用账号「${pendingAction?.item.username}」？`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingAction?.kind === 'revoke'
                ? '取消后该学员的学习类请求立即被拒绝（现有登录保持有效，客户端回到未开通提示）；可随时重新开通。'
                : pendingAction?.kind === 'disable'
                  ? '停用后该账号现有登录、设备访问与刷新令牌立即失效，且无法再登录；可随时重新启用。'
                  : '启用后该账号可重新登录并保留原有课程权限状态；此前被吊销的会话与设备令牌不会复活，需要重新登录。'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy === 'toggle'}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy === 'toggle'}
              onClick={(event) => {
                event.preventDefault()
                void submitPendingAction()
              }}
            >
              {busy === 'toggle'
                ? '处理中…'
                : pendingAction?.kind === 'revoke'
                  ? '确认取消开通'
                  : pendingAction?.kind === 'disable'
                    ? '确认停用'
                    : '确认启用'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
