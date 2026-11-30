import 'server-only'
import { EventEmitter } from 'node:events'

/**
 * 同进程的「课程有新动静」信号（arch/08 §3）。
 *
 * SSE 事件流是快照轮询：忙时 300ms 一拍，空闲 2.5s 一拍。发消息后若不叫醒它，
 * 「Agent 正在工作…」与流式正文要等满一拍才上屏——最坏 2.5s 空白，
 * 正好卡在用户「它到底有没有收到」的那一下。
 *
 * 发消息与回答都发生在 web 进程里，与 SSE 循环同进程：进程内事件通知即可，
 * 不引中间件。跨进程的那部分（worker 产出的流式内容）仍走
 * `agent_live_turns` 那一行——两者各管一段，不重叠。
 */
const emitter = new EventEmitter()
emitter.setMaxListeners(0)

/** 叫醒该课程的 SSE 循环（发消息、回答确认卡后调用）。 */
export function notifyCourseActivity(courseId: string): void {
  emitter.emit(courseId)
}

/**
 * 等一拍：有动静立刻醒，否则到点醒。
 * 唤醒后 SSE 循环立刻取一次快照——「在途」状态因此能在几百毫秒内上屏。
 */
export function waitForCourseActivity(courseId: string, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(finish, ms)
    function finish(): void {
      clearTimeout(timer)
      emitter.off(courseId, onActivity)
      resolve()
    }
    function onActivity(): void {
      finish()
    }
    emitter.once(courseId, onActivity)
  })
}
