/**
 * 设备码授权页（学员端 S3）：展示短码、核对账号口令后批准本次设备授权。
 * 门户定价/注册页上线前，这是设备绑定的唯一入口；生产形态为门户已登录会话
 * 中的一键批准（docs/requirement/学员端需求.md S3）。
 */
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
        margin: '60px auto',
        padding: 24,
        lineHeight: 1.7,
      }}
    >
      <h1>趋势课程 · 设备授权</h1>
      <p>
        核对授权码：
        <strong style={{ fontSize: '1.4em', letterSpacing: '.1em' }}>{userCode ?? '（缺少授权码）'}</strong>
      </p>
      <p>登录你的学员账号以批准这台设备。批准后客户端会自动继续登录。</p>
      <form method="post" action="/v1/auth/device/approve" style={{ display: 'grid', gap: 8 }}>
        <input type="hidden" name="user_code" value={userCode ?? ''} />
        <label>
          用户名
          <input
            name="username"
            required
            autoComplete="username"
            style={{ display: 'block', width: '100%', padding: 8 }}
          />
        </label>
        <label>
          口令
          <input
            name="password"
            type="password"
            required
            autoComplete="current-password"
            style={{ display: 'block', width: '100%', padding: 8 }}
          />
        </label>
        <button type="submit" style={{ padding: '10px 24px', fontSize: 16 }}>
          批准这台设备
        </button>
      </form>
    </main>
  )
}
