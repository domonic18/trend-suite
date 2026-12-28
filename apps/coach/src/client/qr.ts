import { renderSVG } from 'uqr'

/**
 * 授权页二维码：插件本机渲染（不依赖外部图片服务，P11 下也不受宿主 CSP 影响）。
 * 固定白底深色块——不读取宿主主题 token，深色主题下也可扫。
 */
export function qrSvg(text: string): string {
  return renderSVG(text, {
    ecc: 'M',
    border: 2,
    whiteColor: '#ffffff',
    blackColor: '#111111',
  })
}
