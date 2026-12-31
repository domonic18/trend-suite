import React from 'react'
import type { Translate } from '../../lib/errors.js'

/**
 * 对话区空态：还没选课时引导选课；选了课但还没有消息时给三个示例提问。
 * 示例只填进输入框，不直接发送。
 */
export function ChatEmpty({
  t,
  hasCourse,
  onExample,
}: {
  t: Translate
  hasCourse: boolean
  onExample: (text: string) => void
}): React.ReactElement {
  if (!hasCourse) {
    return (
      <div className="tc-chatEmpty">
        <div className="tc-chatEmptyMark" aria-hidden="true">
          势
        </div>
        <p>{t('chat.pickCourse')}</p>
      </div>
    )
  }
  return (
    <div className="tc-chatEmpty">
      <div className="tc-chatEmptyMark" aria-hidden="true">
        势
      </div>
      <b>{t('chat.emptyTitle')}</b>
      <p>{t('chat.emptyBody')}</p>
      <div className="tc-chatExamples">
        {[t('chat.example1'), t('chat.example2'), t('chat.example3')].map((example) => (
          <button
            key={example}
            type="button"
            className="tc-chatExample"
            onClick={() => onExample(example)}
          >
            {example}
          </button>
        ))}
      </div>
    </div>
  )
}
