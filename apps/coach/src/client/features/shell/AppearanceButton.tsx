import React, { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import type { Translate } from '../../lib/errors.js'
import { CheckIcon, MonitorIcon, MoonIcon, SunIcon } from '../../lib/icons.js'
import type { BrandThemeController } from './theme.js'

/**
 * 头部外观图标钮：图标即当前模式，点开三选一菜单、当前项打勾；持久真相是内置偏好（P15）。
 * 外点 / Esc 收起，选择或收起后焦点回到图标钮。
 */
export function AppearanceButton({
  t,
  appearance,
  className = 'tc-appearance',
}: {
  t: Translate
  appearance: BrandThemeController
  className?: string
}): React.ReactElement {
  const durable = useSyncExternalStore(
    appearance.subscribe,
    appearance.getDurable,
    appearance.getDurable,
  )
  const [open, setOpen] = useState(false)
  const menuId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const options = [
    { value: 'light' as const, label: t('appearance.light'), Icon: SunIcon },
    { value: 'dark' as const, label: t('appearance.dark'), Icon: MoonIcon },
    { value: 'system' as const, label: t('appearance.system'), Icon: MonitorIcon },
  ]
  const current = options.find((option) => option.value === durable) ?? options[0]!
  const CurrentIcon = current.Icon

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

  const close = (): void => {
    setOpen(false)
    triggerRef.current?.focus()
  }

  return (
    <div className="tc-appearanceWrap" data-mode={durable} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={className}
        title={`${t('appearance.title')}：${current.label}`}
        aria-label={`${t('appearance.title')}：${current.label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <CurrentIcon size={16} />
      </button>
      {open ? (
        <div className="tc-appearanceMenu" id={menuId} role="menu" aria-label={t('appearance.title')}>
          {options.map(({ value, label, Icon }) => (
            <button
              key={value}
              type="button"
              role="menuitemradio"
              className="tc-appearanceOption"
              data-mode={value}
              aria-checked={durable === value}
              onClick={() => {
                if (value !== durable) appearance.setAppearance(value)
                close()
              }}
            >
              <Icon size={14} />
              <span>{label}</span>
              <CheckIcon size={14} className="tc-appearanceCheck" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
