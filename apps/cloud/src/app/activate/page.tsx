import type { CSSProperties } from 'react'

/**
 * 设备码授权页（学员端 S3）：扫码到达本页，核对授权码后用学员账号口令批准。
 * 门户定价/注册页上线前，这是设备绑定的唯一入口；生产形态为门户已登录会话
 * 中的一键批准（docs/requirement/学员端需求.md S3）。
 */
export const viewport = { width: 'device-width', initialScale: 1 }

const inputStyle: CSSProperties = {
  display: 'block',
  width: '100%',
  boxSizing: 'border-box',
  minHeight: 44,
  padding: '8px 12px',
  fontSize: 16,
  border: '1px solid #d9dfeb',
  borderRadius: 8,
  marginTop: 4,
}

export default async function ActivatePage({
  searchParams,
}: {
  searchParams: Promise<{ user_code?: string }>
}) {
  const { user_code: userCode } = await searchParams
  return (
    <main
      style={{
        fontFamily: 'system-ui',
        maxWidth: 480,
        margin: '32px auto',
        padding: 20,
        lineHeight: 1.7,
      }}
    >
      <h1 style={{ fontSize: 22 }}>趋势课程 · 设备授权</h1>
      <p>
        核对授权码：
        <strong style={{ fontSize: '1.4em', letterSpacing: '.1em' }}>{userCode ?? '（缺少授权码）'}</strong>
      </p>
      <p>用手机扫描客户端登录向导上的二维码打开本页，核对四位数字后，用学员账号登录并批准这台设备。批准后客户端会自动继续登录。</p>
      <form method="post" action="/v1/auth/device/approve" style={{ display: 'grid', gap: 14 }}>
        <input type="hidden" name="user_code" value={userCode ?? ''} />
        <label>
          用户名
          <input name="username" required autoComplete="username" style={inputStyle} />
        </label>
        <label>
          密码
          <input
            name="password"
            type="password"
            required
            autoComplete="current-password"
            style={inputStyle}
          />
        </label>
        <button
          type="submit"
          style={{
            minHeight: 46,
            fontSize: 16,
            border: 'none',
            borderRadius: 8,
            background: '#2563eb',
            color: '#fff',
          }}
        >
          批准这台设备
        </button>
      </form>
      <p style={{ fontSize: 13, color: '#64748b' }}>
        提示「账号未授权，请联系管理员」时，请让管理员在运营控制台授权（启用）该学员账号后重试。
      </p>
    </main>
  )
}
