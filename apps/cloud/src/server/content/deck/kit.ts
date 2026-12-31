import 'server-only'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DECK_KIT_VERSION } from '@trend-suite/contracts'

/**
 * 课件套件资源（arch/06 §14）：样式与脚本是随镜像走的静态文件，进程内读一次。
 * 目录经 process.cwd() 定位（web 与 worker 的 cwd 都是应用根，与技能包同口径）。
 */

export const DECK_KIT_DIR = join(process.cwd(), 'src', 'server', 'content', 'deck', 'kit')

let cached: { css: string; js: string } | null = null

export function deckKit(): { version: number; css: string; js: string } {
  cached ??= {
    css: readFileSync(join(DECK_KIT_DIR, 'kit.css'), 'utf8'),
    js: readFileSync(join(DECK_KIT_DIR, 'kit.js'), 'utf8'),
  }
  return { version: DECK_KIT_VERSION, ...cached }
}
