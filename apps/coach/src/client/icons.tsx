import React from 'react'

interface GlyphProps {
  size?: number
  className?: string
}

function Glyph({
  size = 16,
  className,
  children,
}: GlyphProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {children}
    </svg>
  )
}

export function BookIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="M5 5.8A2.3 2.3 0 0 1 7.3 3.5H19v15.2H7.3A2.3 2.3 0 0 0 5 21V5.8Z" />
      <path d="M19 18.7H7.3A2.3 2.3 0 0 0 5 21" />
      <path d="M8.5 7.5h6.2M8.5 11h5" />
    </Glyph>
  )
}

export function RefreshIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="M20 11a8 8 0 0 0-14.6-3.8L4 9" />
      <path d="M4 4v5h5" />
      <path d="M4 13a8 8 0 0 0 14.6 3.8L20 15" />
      <path d="M20 20v-5h-5" />
    </Glyph>
  )
}

export function ChevronLeftIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="m14.5 5-7 7 7 7" />
    </Glyph>
  )
}

export function ChevronRightIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="m9.5 5 7 7-7 7" />
    </Glyph>
  )
}

export function ChevronDownIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="m5 9.5 7 7 7-7" />
    </Glyph>
  )
}

export function LogoutIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="M10 4H6.5A2.5 2.5 0 0 0 4 6.5v11A2.5 2.5 0 0 0 6.5 20H10" />
      <path d="M9 12h11M16.5 8.5 20 12l-3.5 3.5" />
    </Glyph>
  )
}

export function SendIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="m21 3-7.2 18-3.5-7.3L3 10.2 21 3Z" />
      <path d="m10.3 13.7 4.2-4.2" />
    </Glyph>
  )
}

export function PlayIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="m8.5 5.5 10 6.5-10 6.5v-13Z" fill="currentColor" />
    </Glyph>
  )
}

export function SparkIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="m12 3 1.7 4.8L18.5 9.5l-4.8 1.7L12 16l-1.7-4.8L5.5 9.5l4.8-1.7L12 3Z" />
      <path d="m18.5 14.5.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" />
    </Glyph>
  )
}

export function AlertIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="M12 4 3 20h18L12 4Z" />
      <path d="M12 10v4.3" />
      <circle cx="12" cy="17.2" r=".7" fill="currentColor" stroke="none" />
    </Glyph>
  )
}

export function InfoIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v6" />
      <circle cx="12" cy="7.8" r=".8" fill="currentColor" stroke="none" />
    </Glyph>
  )
}

export function SettingsIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" />
    </Glyph>
  )
}

export function MoonIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z" />
    </Glyph>
  )
}

export function SunIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.6v2.4M12 19v2.4M2.6 12H5M19 12h2.4M5.3 5.3l1.7 1.7M17 17l1.7 1.7M18.7 5.3 17 7M7 17l-1.7 1.7" />
    </Glyph>
  )
}

/** 跟随系统（显示器）。 */
export function MonitorIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </Glyph>
  )
}

export function PlusIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="M12 5v14M5 12h14" />
    </Glyph>
  )
}

export function PencilIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3z" />
    </Glyph>
  )
}

export function TrashIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
    </Glyph>
  )
}

export function CheckIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="M5 12.5l4.2 4.2L19 7" />
    </Glyph>
  )
}

/** 左侧面板（课程目录）开合图标。 */
export function PanelLeftIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M9 4.5v15" />
    </Glyph>
  )
}

/** 右侧面板（伴学对话栏）开合图标。 */
export function PanelRightIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
      <path d="M15 4.5v15" />
    </Glyph>
  )
}

export function SearchIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m20 20-4.3-4.3" />
    </Glyph>
  )
}

export function ClockIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </Glyph>
  )
}

export function ArrowRightIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="M5 12h14M13 6l6 6-6 6" />
    </Glyph>
  )
}

/** 品牌标「势」字块：随宿主品牌 token 取色，纯色不渐变（原型 .mark 同源）。 */
export function BrandMark({ size = 24, className }: GlyphProps): React.ReactElement {
  return (
    <span
      aria-hidden="true"
      className={className ?? 'tc-brandMark'}
      style={{
        display: 'inline-grid',
        placeItems: 'center',
        inlineSize: size,
        blockSize: size,
        borderRadius: Math.round(size * 0.29),
        background: 'var(--dsw-alias-brand-primary, #4F46E5)',
        color: 'var(--dsw-alias-brand-primary-invert, #fff)',
        fontSize: Math.round(size * 0.5),
        fontWeight: 800,
        lineHeight: 1,
        letterSpacing: 0,
        userSelect: 'none',
      }}
    >
      势
    </span>
  )
}

