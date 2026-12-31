import React from 'react'
import type { RefObject } from 'react'
import type { Translate } from '../../lib/errors.js'
import { PanelRightIcon, SparkIcon } from '../../lib/icons.js'
import { ChatPanel } from '../chat/ChatPanel.js'
import { MenuRail } from '../shell/MenuRail.js'
import { CourseListView } from './CourseListView.js'
import { CourseReader } from './CourseReader.js'
import { CourseToc } from './CourseToc.js'
import { CHAT_PANEL_ID } from './CourseHeader.js'
import { CHAT_MAX_WIDTH, CHAT_MIN_WIDTH, CHAT_WIDTH_VAR } from './layout.js'
import type { CourseBodyModel } from './panelModel.js'

/**
 * 登录后的主体区：课程页是四列网格（功能菜单栏 / 课程目录 / 阅读区 / 伴学对话栏），
 * 列表页只有菜单栏与课程卡片网格。列宽由模型给出的 grid 模板驱动；对话栏列缝可拖可键盘调宽，
 * 折叠后缘边留重开钮；窄屏时目录与对话栏改抽屉，点击遮罩（网格本体）收起。
 */
export function CourseBody({
  t,
  model,
  bodyRef,
  readRef,
}: {
  t: Translate
  model: CourseBodyModel
  bodyRef: RefObject<HTMLDivElement | null>
  readRef: RefObject<HTMLDivElement | null>
}): React.ReactElement {
  const { panel, toc, chat } = model
  if (!model.inCourse) {
    return (
      <div className="tc-courseBody" style={{ gridTemplateColumns: model.gridTemplate }}>
        <MenuRail t={t} onHome={() => undefined} />
        <section className="tc-courseList" aria-label={t('course.listTitle')}>
          <CourseListView
            t={t}
            courses={model.list.items}
            loading={model.list.loading}
            error={model.list.error}
            onOpen={model.list.onOpen}
            onRetry={model.list.onRetry}
          />
        </section>
      </div>
    )
  }
  return (
    <div
      ref={bodyRef}
      className={`tc-courseBody${model.tocDrawerOpen ? ' tc-tocOpen' : ''}${model.chatOpen ? ' tc-chatOpen' : ''}${model.resizing ? ' tc-resizing' : ''}`}
      style={
        {
          gridTemplateColumns: model.gridTemplate,
          [CHAT_WIDTH_VAR]: `${model.chatWidth}px`,
        } as React.CSSProperties
      }
      onClick={(event) => {
        if (event.target === event.currentTarget) model.onBackdropClick()
      }}
    >
      <MenuRail t={t} onHome={model.onHome} />
      {toc.available && toc.outline !== null ? (
        <CourseToc
          t={t}
          outline={toc.outline}
          open={toc.open}
          collapsed={toc.collapsed}
          currentSectionId={toc.currentSectionId}
          onToggle={model.onToggleToc}
          onSelect={model.onSelectSection}
        />
      ) : null}
      <section className="tc-courseRead" ref={readRef} aria-label={t('course.title')}>
        <div className="tc-courseReadInner">
          <CourseReader t={t} model={model.reader} />
        </div>
      </section>
      <ChatPanel
        t={t}
        courseId={chat.courseId}
        sectionTitle={chat.sectionTitle}
        buildContext={chat.buildContext}
        onQuestionSent={chat.onQuestionSent}
        onAuthFailure={chat.onAuthFailure}
        onRequestClose={chat.onRequestClose}
        collapsed={chat.collapsed}
      />
      {panel.desktop ? (
        panel.layout.chatCollapsed ? (
          <button
            type="button"
            className="tc-iconBtn tc-reopen tc-reopenChat"
            title={t('layout.expandChat')}
            aria-label={t('layout.expandChat')}
            aria-expanded="false"
            aria-controls={CHAT_PANEL_ID}
            onClick={panel.toggleChat}
          >
            <PanelRightIcon size={14} />
          </button>
        ) : (
          <div
            className="tc-resizer tc-resizerChat"
            role="separator"
            data-tc-resizer=""
            aria-orientation="vertical"
            aria-label={t('layout.resizeChat')}
            aria-valuemin={CHAT_MIN_WIDTH}
            aria-valuemax={CHAT_MAX_WIDTH}
            aria-valuenow={model.chatWidth}
            aria-controls={CHAT_PANEL_ID}
            tabIndex={0}
            onPointerDown={panel.startChatDrag}
            onPointerMove={panel.dragMove}
            onPointerUp={panel.dragEnd}
            onPointerCancel={panel.dragEnd}
            onKeyDown={model.onResizerKeyDown}
          />
        )
      ) : null}
      {model.selection !== null ? (
        <button
          type="button"
          className="tc-selectAsk"
          style={{ top: model.selection.top, left: model.selection.left }}
          onMouseDown={(event) => event.preventDefault()}
          onClick={model.onAskSelection}
        >
          <SparkIcon size={13} />
          {t('course.selectionAsk')}
        </button>
      ) : null}
    </div>
  )
}
