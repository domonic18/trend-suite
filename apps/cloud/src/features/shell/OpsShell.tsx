'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'
import { accountAdminRoles, publishRoles } from '@trend-suite/contracts'
import { useSession } from '@/features/accounts/SessionProvider'
import { routes } from '@/lib/routes'
import { ConsoleShell, Crumb, ShellNav } from './ConsoleShell'

const ICON_CONFIG = (
  <path
    d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l-.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.56-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34h.08a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87v.08a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1.86z"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
  />
)

const ICON_PROMPTS = (
  <>
    <path
      d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
    />
    <path d="M14 2v6h6M8 13h8M8 17h6" fill="none" stroke="currentColor" strokeWidth="1.6" />
  </>
)

const ICON_TOOLS = (
  <path
    d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
  />
)

const ICON_MCP = (
  <>
    <path d="M12 22v-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    <path d="M9 8V2M15 8V2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    <path
      d="M18 8v4a6 6 0 0 1-12 0V8z"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    />
  </>
)

const ICON_USAGE = (
  <>
    <path d="M4 19h16" fill="none" stroke="currentColor" strokeWidth="1.6" />
    <path d="M7 15v-4M12 15V7M17 15v-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
  </>
)

const ICON_RUNS = (
  <path
    d="M3 12h4l2.5-6 5 12 2.5-6H21"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
  />
)

const ICON_WORKBENCH = (
  <path
    d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5zM20 17H6.5A2.5 2.5 0 0 0 4 19.5"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
  />
)

const ICON_PUBLISH = (
  <>
    <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.6" />
    <path
      d="M8.5 12.2l2.4 2.4 4.6-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </>
)

const ICON_ACCOUNTS = (
  <>
    <circle cx="12" cy="8" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.6" />
    <path
      d="M4.5 20c1.4-3.4 4.2-5 7.5-5s6.1 1.6 7.5 5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
    />
  </>
)

function currentSection(pathname: string): { key: string; label: string; isRunDetail?: boolean } {
  if (pathname === routes.opsPublish || pathname.startsWith(`${routes.opsPublish}/`)) {
    return { key: 'publish', label: '发布交接' }
  }
  if (pathname === routes.opsAccounts || pathname.startsWith(`${routes.opsAccounts}/`)) {
    return { key: 'accounts', label: '账号管理' }
  }
  if (pathname.startsWith(routes.opsPrompts)) return { key: 'prompts', label: '提示词' }
  if (pathname.startsWith(routes.opsTools)) return { key: 'tools', label: '工具接口' }
  if (pathname.startsWith(routes.opsMcp)) return { key: 'mcp', label: 'MCP 服务' }
  if (pathname.startsWith(routes.opsUsage)) return { key: 'usage', label: '运行统计' }
  if (pathname === routes.opsRuns || pathname.startsWith(`${routes.opsRuns}/`)) {
    return { key: 'runs', label: '运行记录', isRunDetail: pathname !== routes.opsRuns }
  }
  return { key: 'ops', label: '运营配置' }
}

/** 运营控制台多页外壳：挂在 (console)/ops/layout 上，切换设置页不卸载壳。 */
export function OpsShell(props: { children: ReactNode }) {
  const pathname = usePathname()
  const active = currentSection(pathname)
  const { user } = useSession()
  // 发布交接与账号管理只对 operator / admin 开放：producer 能进运营台只读，但不见这两项。
  const canPublish = user !== null && (publishRoles as readonly string[]).includes(user.role)
  const canAccounts = user !== null && (accountAdminRoles as readonly string[]).includes(user.role)

  const crumbItems =
    active.key === 'ops'
      ? [{ label: '生产工作台', href: routes.workbench.index }, { label: '运营配置' }]
      : active.isRunDetail
        ? [
            { label: '生产工作台', href: routes.workbench.index },
            { label: '运营控制台', href: routes.ops },
            { label: '运行记录', href: routes.opsRuns },
            { label: '运行详情' },
          ]
        : [
            { label: '生产工作台', href: routes.workbench.index },
            { label: '运营控制台', href: routes.ops },
            { label: active.label },
          ]

  return (
    <ConsoleShell
      areaLabel="运营控制台"
      nav={
        <>
          <ShellNav
            group="配置"
            items={[
              { key: 'ops', label: '运营配置', href: routes.ops, icon: ICON_CONFIG, active: active.key === 'ops' },
              {
                key: 'prompts',
                label: '提示词',
                href: routes.opsPrompts,
                icon: ICON_PROMPTS,
                active: active.key === 'prompts',
              },
              {
                key: 'tools',
                label: '工具接口',
                href: routes.opsTools,
                icon: ICON_TOOLS,
                active: active.key === 'tools',
              },
              {
                key: 'mcp',
                label: 'MCP 服务',
                href: routes.opsMcp,
                icon: ICON_MCP,
                active: active.key === 'mcp',
              },
            ]}
          />
          <ShellNav
            group="可观测"
            items={[
              {
                key: 'usage',
                label: '运行统计',
                href: routes.opsUsage,
                icon: ICON_USAGE,
                active: active.key === 'usage',
              },
              {
                key: 'runs',
                label: '运行记录',
                href: routes.opsRuns,
                icon: ICON_RUNS,
                active: active.key === 'runs',
              },
            ]}
          />
          {canPublish || canAccounts ? (
            <ShellNav
              group="交付"
              items={[
                ...(canPublish
                  ? [
                      {
                        key: 'publish',
                        label: '发布交接',
                        href: routes.opsPublish,
                        icon: ICON_PUBLISH,
                        active: active.key === 'publish',
                      },
                    ]
                  : []),
                ...(canAccounts
                  ? [
                      {
                        key: 'accounts',
                        label: '账号管理',
                        href: routes.opsAccounts,
                        icon: ICON_ACCOUNTS,
                        active: active.key === 'accounts',
                      },
                    ]
                  : []),
              ]}
            />
          ) : null}
        </>
      }
      sidebarExtra={
        <Link className="ops-entry" href={routes.workbench.index}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {ICON_WORKBENCH}
          </svg>
          生产工作台
        </Link>
      }
      crumb={<Crumb items={crumbItems} />}
    >
      {props.children}
    </ConsoleShell>
  )
}
