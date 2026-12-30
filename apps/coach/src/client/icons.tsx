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

/** Guide capsule glyph: a book page joined to a rising trend. */
export function TrendGlyph({ size = 22, className }: GlyphProps) {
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
      <path d="M4 5.3c2.8-.7 5.4-.3 8 1.2 2.6-1.5 5.2-1.9 8-1.2v12.1c-2.8-.7-5.4-.3-8 1.2-2.6-1.5-5.2-1.9-8-1.2V5.3Z" />
      <path d="M12 6.5v12.1" />
      <path d="m6.4 13.6 2-1.8 1.7 1.1 2.2-2.8" />
      <circle cx="6.4" cy="13.6" r=".75" fill="currentColor" stroke="none" />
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

export function ExternalLinkIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="M13 5h6v6M19 5l-8 8" />
      <path d="M10 6H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" />
    </Glyph>
  )
}

export function CheckIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="m5 12.5 4.2 4.2L19 6.7" />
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

export function WalletIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v10a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5v-10Z" />
      <path d="M4 9h16M15 13h5v3h-5a1.5 1.5 0 0 1 0-3Z" />
    </Glyph>
  )
}

export function ArrowLeftIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="M19 12H5M11 18l-6-6 6-6" />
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

export function HistoryIcon(props: GlyphProps) {
  return (
    <Glyph {...props}>
      <path d="M4 12a8 8 0 1 0 2.3-5.6L4 8.5" />
      <path d="M4 4v4.5h4.5" />
      <path d="M12 8v4.3l3 1.7" />
    </Glyph>
  )
}

/** 品牌标「势」字块：随宿主品牌 token 取色，纯色不渐变（原型 .mark / .hero-mark 同源）。 */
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

