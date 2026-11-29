import { routes } from '@/lib/routes'

/**
 * 主题防闪白脚本（arch/08 §6）：工作台默认深色，读取本地偏好写 <html> 的
 * data-wb-theme。
 *
 * 放在**根 layout**（next/script beforeInteractive）：只有这样脚本才会随首屏
 * HTML 一起送达、在首次绘制前执行。挂在子 layout 的普通 <script> 会被 React
 * 从 HTML 里摘走（只留在 RSC 载荷里），既挡不住闪白，还会让整棵树 hydration
 * 失配重渲染。
 *
 * 作用域：只对控制台区（工作台/运营台）生效——门户与登录页保持浅色。
 * 路径前缀从 routes 生成，路由改了这里跟着改（脚本是字符串，导不进常量）。
 */
const CONSOLE_PREFIXES = [routes.workbench.index, routes.ops]

export const THEME_BOOTSTRAP = `(() => {
  try {
    var p = location.pathname;
    var prefixes = ${JSON.stringify(CONSOLE_PREFIXES)};
    var inConsole = prefixes.some(function (pre) { return p === pre || p.indexOf(pre + '/') === 0 });
    if (!inConsole) return;
    var saved = localStorage.getItem('wb.theme') /* = storageKeys.theme（脚本是字符串，无法 import；改名须同步） */;
    document.documentElement.setAttribute('data-wb-theme', saved === 'light' ? 'light' : 'dark');
  } catch (e) {
    document.documentElement.setAttribute('data-wb-theme', 'dark');
  }
})();`
