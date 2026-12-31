'use client'

import { routes } from '@/lib/routes'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/kit/feedback'

import { useEffect, type ReactNode } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import type { SessionUser } from '@trend-suite/contracts'
import { useSession } from '@/features/accounts/SessionProvider'
import { accessFor, canEnterArea, type ConsoleArea } from './access'
import { OpsSkeleton, WorkbenchSkeleton } from './ConsoleSkeleton'

/**
 * 控制台闸门（迭代 9）：登录与角色在这里收口。
 *
 * 以前每个页面各写一份守卫，页面切换时守卫重跑 → 整页闪「正在校验登录状态…」。
 * 现在守卫挂在 (console) layout 上，路由切换不卸载 → 只在首次进入时校验一次，
 * 校验期间壳还在、内容区是骨架。
 *
 * 闸门只管「能不能进」；顶栏与侧栏由各区自己的外壳画
 * （工作台 WorkbenchShell、运营控制台 OpsShell），避免双层壳。
 */

type GatedArea = Exclude<ConsoleArea, 'public'>

const DENIED: Record<GatedArea, { name: string; hint: string }> = {
  workbench: {
    name: '生产工作台',
    hint: '生产工作台仅对 producer / operator / admin 开放，学员入口在官网门户。',
  },
  ops: { name: '运营控制台', hint: '运营控制台仅对 operator / admin 开放。' },
  'ops-publish': { name: '发布交接', hint: '发布交接仅对 operator / admin 开放。' },
  'ops-accounts': { name: '账号管理', hint: '账号管理仅对 operator / admin 开放。' },
}

function skeletonOf(area: GatedArea, rows?: number) {
  return area === 'workbench' ? (
    <WorkbenchSkeleton {...(rows === undefined ? {} : { rows })} />
  ) : (
    <OpsSkeleton />
  )
}

function Denied(props: { user: SessionUser; area: GatedArea; onLogout: () => void }) {
  return (
    <main className="mx-auto w-full max-w-[min(1160px,calc(100vw-48px))] pt-[26px] pb-[60px]">
      <EmptyState
        title={
          <>
            账号 <b>{props.user.username}</b>（{props.user.role}）不能进入{DENIED[props.area].name}
          </>
        }
        description={DENIED[props.area].hint}
        action={
          <Button variant="outline" size="sm" onClick={props.onLogout}>
            退出登录
          </Button>
        }
      />
    </main>
  )
}

export function ConsoleGate({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const session = useSession()
  const area = accessFor(pathname)

  const anonymous = area !== 'public' && session.status === 'anonymous'
  useEffect(() => {
    if (anonymous) router.replace(routes.login)
  }, [anonymous, router])

  if (area === 'public') return <>{children}</>

  // 首帧必须与服务端一致：服务端渲染的是骨架，客户端首帧也必须是骨架。
  //
  // 曾经在这里开过「乐观会话」分支（token 在手就先画真壳，typeof window 判端）——
  // 服务端画骨架、客户端画壳，React 对不上 → 整棵树 hydration 失配重渲染，
  // 骨架照样闪一下，还多一次全量重绘。骨架与服务端同构，视觉上是连续的。
  if (session.status === 'loading') {
    return skeletonOf(area)
  }

  if (session.status === 'anonymous') {
    // 跳登录页的那一帧不画内容——避免闪出无壳的内容页。
    return skeletonOf(area, 1)
  }

  const user = session.user
  if (!user) return skeletonOf(area, 1)
  if (!canEnterArea(area, user.role)) {
    return (
      <Denied
        user={user}
        area={area}
        onLogout={() => {
          void session.logout().then(() => router.replace(routes.login))
        }}
      />
    )
  }

  return <>{children}</>
}
