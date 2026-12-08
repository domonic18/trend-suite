'use client'

import { routes } from '@/lib/routes'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ApiError } from '@/features/lib/http'
import { sendAgentMessage } from '@/features/agent-chat/api'
import { createCourse } from '../api'
import { setDraftNotice } from './draftNotice'
import { pickThree } from './topic-suggestions'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'

/**
 * 新建课程（极简单字段）：课程主题 → 交给 Agent。主题同时是课程名来源
 * （首行截断）与 Agent 的起草目标（全文）；素材不在建课时勾选——课程建完后
 * 在方案页点「选择素材，开始制作」挑（带封面的素材墙），挑完 Agent 才起跑。
 *
 * 建课即开一条方案期 Agent 会话，但建课本身只留痕不叫醒（wake:false）：
 * 对话流里第一条是「页面操作 · 建课」，教师挑完素材、Agent 有活可干才开口。
 */
export function NewCoursePanel({
  onCancel,
  onCreated,
}: {
  onCancel: () => void
  /** 课程建好后回调（课程 id）。 */
  onCreated: (courseId: string) => void
}) {
  const router = useRouter()
  const [topic, setTopic] = useState('')
  const [suggestions, setSuggestions] = useState(() => pickThree())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    const goal = topic.trim()
    if (goal.length === 0 || busy) return
    setBusy(true)
    setError(null)
    try {
      const course = await createCourse({
        // 课程名取主题首行（≤120）；改名走课程列表的改名入口
        title: (goal.split('\n')[0] ?? goal).slice(0, 120),
        goal,
      })
      try {
        // 方案期 Agent 会话开线：建课留痕进流（页面动作），不叫醒模型。
        await sendAgentMessage(
          course.id,
          'plan',
          `已创建课程，课程目标：${goal}。素材待挑选——教师在方案页挑选素材后再发起起草。`,
          '建课',
          false,
        )
      } catch (err) {
        // 课程已经建好（不回滚）：原因带到方案页显示，别让教师再建一门课。
        setDraftNotice(err instanceof ApiError ? err.message : 'Agent 会话未启动，请到方案页发起')
      }
      onCreated(course.id)
      router.push(routes.workbench.course(course.id))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '创建课程失败')
      setBusy(false)
    }
  }

  return (
    <section className="mx-auto w-full max-w-[560px] py-6" aria-label="新建课程">
      <div className="rounded-xl border border-line bg-bg shadow-sm">
        <div className="border-b border-line px-5 py-4">
          <h2 className="text-[15px] font-semibold">新建课程</h2>
        </div>

        <div className="px-5 pt-4 pb-1">
          {error ? (
            <Alert variant="destructive" className="mb-3.5">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          <div className="mb-3.5 grid gap-1.5">
            <Label htmlFor="nc-topic">课程主题</Label>
            <Textarea
              id="nc-topic"
              rows={3}
              maxLength={2000}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="如：用趋势线判断买卖点——从画法到实盘决策"
              autoFocus
            />
            {/* 推荐选题胶囊：点击填入主题框（不动提交流程），帮教师越过空白输入框 */}
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => setTopic(suggestion)}
                  className="rounded-full border border-line bg-bg px-2.5 py-1 text-[11px] text-mut transition-colors hover:border-pri hover:text-pri"
                >
                  {suggestion}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setSuggestions(pickThree(suggestions))}
                className="text-[11px] text-faint underline-offset-2 transition-colors hover:text-pri hover:underline"
              >
                换一批
              </button>
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t border-line px-5 py-3.5">
          <Button variant="outline" onClick={onCancel}>
            取消
          </Button>
          <Button disabled={topic.trim().length === 0 || busy} onClick={() => void submit()}>
            {busy ? '正在创建…' : '创建课程'}
          </Button>
        </div>
      </div>
    </section>
  )
}
