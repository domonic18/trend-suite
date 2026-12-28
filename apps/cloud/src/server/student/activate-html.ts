import 'server-only'

/** 授权流 HTML 结果页（表单 POST 无 JS，成功与失败都以结果页呈现；移动端优先）。 */

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

export function htmlPage(
  title: string,
  body: string,
  options: { status?: number; link?: { href: string; label: string } } = {},
): Response {
  const link = options.link
    ? `<p><a href="${escapeHtml(options.link.href)}" style="color:#2563eb">${escapeHtml(options.link.label)}</a></p>`
    : ''
  return new Response(
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">` +
      `<meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>` +
      `<body style="font-family:system-ui;max-width:480px;margin:60px auto;padding:24px;line-height:1.7">` +
      `<h1 style="font-size:22px">${escapeHtml(title)}</h1><p>${escapeHtml(body)}</p>${link}</body></html>`,
    {
      status: options.status ?? 200,
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
    },
  )
}
