import React, { useEffect, useId, useRef, useState } from 'react'
import type { SessionUser, StudentBillingSummaryResponse } from '@trend-suite/contracts'
import { accountInitial, accountLabel } from './account.js'
import { apiRequest } from '../../lib/api.js'
import type { Translate } from '../../lib/errors.js'
import { ChevronDownIcon, LogoutIcon } from '../../lib/icons.js'

export interface AccountMenuProps {
  t: Translate
  user: SessionUser
  loggingOut: boolean
  onLogout: () => void
}

/**
 * 课程页头部的账号芯片：头像首字 + 昵称；点开看账号名 / 问答余额 / 退出登录。
 * 余额首次展开时懒取，失败就不显示这一行（芯片本身不因余额失败报错）。
 */
export function AccountMenu({ t, user, loggingOut, onLogout }: AccountMenuProps): React.ReactElement {
  const [open, setOpen] = useState(false)
  const [balance, setBalance] = useState<StudentBillingSummaryResponse | null>(null)
  const menuId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open || balance !== null) return
    let cancelled = false
    void apiRequest<StudentBillingSummaryResponse>('/billing/summary')
      .then((summary) => {
        if (!cancelled) setBalance(summary)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [open, balance])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return
      setOpen(false)
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const label = accountLabel(user)
  return (
    <div className="tc-accountWrap" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="tc-account"
        title={t('account.menuLabel')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="tc-accountAva" aria-hidden="true">{accountInitial(label)}</span>
        <span className="tc-accountName">{label}</span>
        <ChevronDownIcon size={12} />
      </button>
      {open ? (
        <div className="tc-accountMenu" id={menuId} role="menu" aria-label={t('account.menuLabel')}>
          <div className="tc-accountMenuHead">
            <div className="tc-accountMenuName">{label}</div>
            <div className="tc-accountHandle">@{user.username}</div>
          </div>
          {balance !== null ? (
            <div className="tc-accountBalance">
              <span>{t('balance.label')}</span>
              <b>{t('balance.unit', { balance: balance.balance })}</b>
            </div>
          ) : null}
          <div className="tc-accountSep" />
          <button
            type="button"
            role="menuitem"
            className="tc-accountLogout"
            disabled={loggingOut}
            onClick={onLogout}
          >
            <LogoutIcon size={14} />
            {t('action.logout')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
