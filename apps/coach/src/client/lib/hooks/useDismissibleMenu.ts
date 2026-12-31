import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'

export interface DismissibleMenu {
  open: boolean
  setOpen: Dispatch<SetStateAction<boolean>>
  /** 弹层 id（触发器的 aria-controls 用它）。 */
  menuId: string
  /** 菜单与触发器的共同祖先：外点判定的范围。 */
  rootRef: RefObject<HTMLDivElement | null>
  /** 触发器：Escape 或选中菜单项后把焦点还给它。 */
  triggerRef: RefObject<HTMLButtonElement | null>
  /** 收起并把焦点还给触发器（选中菜单项时用）。 */
  close: () => void
}

/**
 * 头部小菜单的共用开合行为：外点 / Escape 收起，Escape 后焦点回触发器。
 * 账号菜单、外观菜单、会话列表共用这一份，不再各写一份 document 监听器。
 */
export function useDismissibleMenu(): DismissibleMenu {
  const [open, setOpen] = useState(false)
  const menuId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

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

  const close = useCallback((): void => {
    setOpen(false)
    triggerRef.current?.focus()
  }, [])

  return { open, setOpen, menuId, rootRef, triggerRef, close }
}
