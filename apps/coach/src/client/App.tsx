import React, { useCallback, useEffect, useRef, useState } from 'react'
import type {
  StudentBillingSummaryResponse,
  StudentCitation,
  StudentCourseListResponse,
  StudentCourseSummary,
  StudentProgressResponse,
  StudentQaContext,
  StudentSection,
  StudentUser,
} from '@trend-suite/contracts'
import type { CoachLastQa, CoachStatus, CoachStudyState } from '../shared/model.js'
import { apiRequest } from './api.js'
import { AuthView } from './AuthView.js'
import { CoachBilling } from './Billing.js'
import { errorText, isAuthError } from './errors.js'
import type { Translate } from './errors.js'
import { LogoutIcon, RefreshIcon, TrendGlyph, WalletIcon } from './icons.js'
import { LastQa } from './LastQa.js'
import { subscribeCoachJump } from './jump.js'
import { CoachLearn } from './Learn.js'
import { COACH_CSS } from './styles.js'
import type { CoachTab, LearnNav } from './types.js'
import { ErrorPanel, Footer } from './ui.js'

const EMPTY_DATA = {
  account: null as StudentUser | null,
  courses: null as StudentCourseSummary[] | null,
  billing: null as StudentBillingSummaryResponse | null,
}

const EMPTY_ERRORS = { account: null as unknown, courses: null as unknown, billing: null as unknown }

interface DshInputActions {
  captureInsertion: () => unknown
  insertText: (text: string, span: unknown) => boolean
}

export interface CoachAppProps {
  t: Translate
  /** rightbar tab 是 session 作用域 slot，标准 props 会带当前 DSH 会话 id。 */
  sessionId?: string
  /** 向 DSH 自己的 composer 插入草稿；不自行实现 AI 对话框。 */
  inputActions?: DshInputActions
}

export function CoachApp({ t, sessionId, inputActions }: CoachAppProps): React.ReactElement {
  const [reloadToken, setReloadToken] = useState(0)
  const [status, setStatus] = useState<CoachStatus | null>(null)
  const [statusError, setStatusError] = useState<unknown>(null)
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState(EMPTY_DATA)
  const [dataErrors, setDataErrors] = useState(EMPTY_ERRORS)
  const [authNotice, setAuthNotice] = useState<unknown>(null)
  const [actionError, setActionError] = useState<unknown>(null)
  const [loggingOut, setLoggingOut] = useState(false)
  const [tab, setTab] = useState<CoachTab>('learn')
  const [nav, setNav] = useState<LearnNav>({ kind: 'courses' })
  const [lastQa, setLastQa] = useState<CoachLastQa | null>(null)
  const lastQaSeen = useRef<string | null>(null)
  const [askFeedback, setAskFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const askFeedbackTimer = useRef<number | undefined>(undefined)

  const reloadAll = useCallback(() => {
    setActionError(null)
    setReloadToken((value) => value + 1)
  }, [])

  const syncStudyContext = useCallback(
    (context: StudentQaContext | undefined): void => {
      if (sessionId === undefined || sessionId === '') return
      void apiRequest<{ ok: true }>('/study/context', {
        method: 'POST',
        body: { sessionId, context: context ?? null },
      }).catch(() => undefined)
    },
    [sessionId],
  )

  const leaveSignedInState = useCallback(
    (notice: unknown) => {
      setAuthNotice(notice)
      setStatus((previous) => (previous === null ? null : { ...previous, signedIn: false }))
      setData(EMPTY_DATA)
      setDataErrors(EMPTY_ERRORS)
      setLastQa(null)
      setNav({ kind: 'courses' })
      setTab('learn')
      syncStudyContext(undefined)
    },
    [syncStudyContext],
  )

  const handleAuthFailure = useCallback(
    (error: unknown): boolean => {
      if (!isAuthError(error)) return false
      leaveSignedInState(error)
      return true
    },
    [leaveSignedInState],
  )

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setStatusError(null)
    void (async () => {
      try {
        const next = await apiRequest<CoachStatus>('/status')
        if (cancelled) return
        setStatus(next)
        if (!next.signedIn) {
          setData(EMPTY_DATA)
          setDataErrors(EMPTY_ERRORS)
          setLoading(false)
          return
        }
        const results = await Promise.allSettled([
          apiRequest<{ user: StudentUser }>('/account'),
          apiRequest<StudentCourseListResponse>('/courses'),
          apiRequest<StudentBillingSummaryResponse>('/billing/summary'),
        ])
        if (cancelled) return
        const authFailure = results.find(
          (result): result is PromiseRejectedResult =>
            result.status === 'rejected' && isAuthError(result.reason),
        )
        if (authFailure !== undefined) {
          leaveSignedInState(authFailure.reason)
          setLoading(false)
          return
        }
        setData({
          account: results[0]?.status === 'fulfilled' ? results[0].value.user : null,
          courses: results[1]?.status === 'fulfilled' ? results[1].value.courses : null,
          billing: results[2]?.status === 'fulfilled' ? results[2].value : null,
        })
        setDataErrors({
          account: results[0]?.status === 'rejected' ? results[0].reason : null,
          courses: results[1]?.status === 'rejected' ? results[1].reason : null,
          billing: results[2]?.status === 'rejected' ? results[2].reason : null,
        })
        setLoading(false)
      } catch (error) {
        if (cancelled) return
        setStatusError(error)
        setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [reloadToken, leaveSignedInState])

  const refreshBilling = useCallback(async (): Promise<void> => {
    try {
      const billing = await apiRequest<StudentBillingSummaryResponse>('/billing/summary')
      setData((previous) => ({ ...previous, billing }))
      setDataErrors((previous) => ({ ...previous, billing: null }))
    } catch (error) {
      if (!handleAuthFailure(error)) {
        setDataErrors((previous) => ({ ...previous, billing: error }))
      }
    }
  }, [handleAuthFailure])

  const signedIn = status?.signedIn === true

  // DSH 对话里的趋势伴学模型由 Host 执行；它完成后这里同步最新引用与余额。
  useEffect(() => {
    if (!signedIn || sessionId === undefined || sessionId === '') {
      setLastQa(null)
      return
    }
    let cancelled = false
    let busy = false
    const poll = async (): Promise<void> => {
      if (busy || cancelled) return
      busy = true
      try {
        const state = await apiRequest<CoachStudyState>(
          `/study/state?sessionId=${encodeURIComponent(sessionId)}`,
        )
        if (cancelled) return
        const next = state.lastQa ?? null
        setLastQa(next)
        if (next !== null && next.requestId !== lastQaSeen.current) {
          lastQaSeen.current = next.requestId
          const usageBalance = next.usage?.balance ?? null
          if (usageBalance !== null) {
            setData((previous) =>
              previous.billing === null
                ? previous
                : { ...previous, billing: { ...previous.billing, balance: usageBalance } },
            )
          }
          void refreshBilling()
        }
      } catch {
        // 轮询是辅助同步；错误不覆盖当前学习页面，下一轮会再试。
      } finally {
        busy = false
      }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 2500)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [signedIn, sessionId, refreshBilling])

  const handleLogout = async (): Promise<void> => {
    if (loggingOut) return
    setLoggingOut(true)
    setActionError(null)
    try {
      await apiRequest<{ ok: true }>('/auth/logout', { method: 'POST' })
      leaveSignedInState(null)
      reloadAll()
    } catch (error) {
      if (!handleAuthFailure(error)) setActionError(error)
    } finally {
      setLoggingOut(false)
    }
  }

  const handleNavigate = (next: LearnNav): void => {
    setNav(next)
    if (next.kind !== 'section') syncStudyContext(undefined)
  }

  const handleSectionLoaded = useCallback(
    (section: StudentSection): void => {
      const next: StudentQaContext = {
        courseId: section.courseId,
        courseTitle: section.courseTitle,
        sectionId: section.id,
        sectionTitle: section.title,
      }
      syncStudyContext(next)
    },
    [syncStudyContext],
  )

  const handleAskSection = useCallback(
    (section: StudentSection): void => {
      const next: StudentQaContext = {
        courseId: section.courseId,
        courseTitle: section.courseTitle,
        sectionId: section.id,
        sectionTitle: section.title,
      }
      syncStudyContext(next)
      if (askFeedbackTimer.current !== undefined) window.clearTimeout(askFeedbackTimer.current)
      let inserted = false
      if (inputActions !== undefined) {
        try {
          const span = inputActions.captureInsertion()
          inserted =
            span !== undefined && span !== null
              ? inputActions.insertText(t('section.askPrompt', { title: section.title }), span)
              : false
        } catch {
          inserted = false
        }
      }
      setAskFeedback(
        inserted
          ? { kind: 'ok', text: t('section.askInserted') }
          : { kind: 'error', text: t('section.askInsertFailed') },
      )
      askFeedbackTimer.current = window.setTimeout(() => setAskFeedback(null), 5000)
    },
    [inputActions, syncStudyContext, t],
  )

  const handleOpenCitation = useCallback(
    (citation: StudentCitation): void => {
      syncStudyContext({
        courseId: citation.courseId,
        sectionId: citation.sectionId,
        sectionTitle: citation.sectionTitle,
      })
      setNav({
        kind: 'section',
        courseId: citation.courseId,
        sectionId: citation.sectionId,
        jump: {
          number: citation.number,
          label: citation.label,
          segmentId: citation.segmentId,
        },
      })
      setTab('learn')
    },
    [syncStudyContext],
  )

  const handleOpenSection = useCallback(
    (courseId: string | undefined, sectionId: string, title: string): void => {
      setNav({
        kind: 'section',
        ...(courseId === undefined ? {} : { courseId }),
        sectionId,
      })
      syncStudyContext({
        ...(courseId === undefined ? {} : { courseId }),
        sectionId,
        sectionTitle: title,
      })
      setTab('learn')
    },
    [syncStudyContext],
  )

  // 对话流里的引用/最近知识点芯片点击 → 打开/前置右栏并跳转（见 client/jump.ts）。
  useEffect(() => {
    if (!signedIn) return undefined
    return subscribeCoachJump((jump) => {
      if (jump.kind === 'citation') handleOpenCitation(jump.citation)
      else handleOpenSection(jump.topic.courseId, jump.topic.sectionId, jump.topic.title)
    })
  }, [signedIn, handleOpenCitation, handleOpenSection])

  const handleClipProgress = useCallback(
    (section: StudentSection, positionMs: number): void => {
      void (async () => {
        try {
          await apiRequest<StudentProgressResponse>('/progress', {
            method: 'POST',
            body: {
              courseId: section.courseId,
              sectionId: section.id,
              positionMs,
            },
          })
        } catch (error) {
          handleAuthFailure(error)
        }
      })()
    },
    [handleAuthFailure],
  )

  const balance = data.billing?.balance
  const balanceAria =
    balance === undefined
      ? t('balance.loading')
      : `${t('balance.label')} ${t('balance.unit', { balance })}`
  const billingFailed = data.billing === null && dataErrors.billing !== null && signedIn

  return (
    <div className="tc-root">
      <style>{COACH_CSS}</style>
      <header className="tc-head">
        <div className="tc-brand" title={data.account?.displayName ?? data.account?.username}>
          <span className="tc-mark" aria-hidden="true">
            <TrendGlyph size={20} />
          </span>
          <div className="tc-brandText">
            <h1 className="tc-title">{t('app.title')}</h1>
            <div className="tc-tagline">{t('app.tagline')}</div>
          </div>
        </div>
        <div className="tc-headActions">
          {signedIn ? (
            <button
              type="button"
              className={`tc-balance${billingFailed ? ' tc-balanceError' : ''}`}
              title={billingFailed ? t('error.loadBilling') : balanceAria}
              aria-label={billingFailed ? t('error.loadBilling') : balanceAria}
              onClick={() => setTab('billing')}
            >
              <WalletIcon size={13} />
              <strong>
                {billingFailed ? '!' : balance === undefined ? '…' : t('balance.unit', { balance })}
              </strong>
            </button>
          ) : null}
          <button
            type="button"
            className="tc-iconBtn"
            title={t('action.refresh')}
            aria-label={t('action.refresh')}
            disabled={loading}
            onClick={reloadAll}
          >
            <span className={loading ? 'tc-spin' : undefined}>
              <RefreshIcon size={16} />
            </span>
          </button>
          {signedIn ? (
            <button
              type="button"
              className="tc-iconBtn"
              title={t('action.logout')}
              aria-label={t('action.logout')}
              disabled={loggingOut}
              onClick={() => void handleLogout()}
            >
              <LogoutIcon size={16} />
            </button>
          ) : null}
        </div>
      </header>

      {status === null ? (
        <div className="tc-content">
          {statusError === null ? (
            <div className="tc-center" role="status">
              <span className="tc-spinner" aria-hidden="true" />
              <p>{t('boot.loading')}</p>
            </div>
          ) : (
            <div className="tc-scroll">
              <ErrorPanel
                title={t('boot.error')}
                message={errorText(statusError, t)}
                actionLabel={t('action.retry')}
                onAction={reloadAll}
              />
            </div>
          )}
        </div>
      ) : !signedIn ? (
        <AuthView
          status={status}
          t={t}
          onSignedIn={reloadAll}
          onReload={reloadAll}
          notice={authNotice}
        />
      ) : (
        <>
          <nav className="tc-tabs" role="tablist" aria-label={t('app.title')}>
            {(['learn', 'billing'] as const).map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={tab === item}
                className={`tc-tab${tab === item ? ' tc-tabOn' : ''}`}
                onClick={() => setTab(item)}
              >
                {t(`tabs.${item}`)}
              </button>
            ))}
          </nav>
          <div className="tc-content">
            {askFeedback !== null ? (
              <div className="tc-topError" role="status">
                <div
                  className={`tc-errorPanel${askFeedback.kind === 'ok' ? ' tc-infoPanel' : ''}`}
                >
                  <p className={`tc-errorBody${askFeedback.kind === 'error' ? ' tc-error' : ''}`}>
                    {askFeedback.text}
                  </p>
                </div>
              </div>
            ) : null}
            {actionError !== null ? (
              <div className="tc-topError">
                <ErrorPanel
                  title={t('error.actionFailed')}
                  message={errorText(actionError, t)}
                />
              </div>
            ) : null}
            {tab === 'learn' && lastQa !== null ? (
              <div className="tc-lastQaWrap">
                <LastQa
                  t={t}
                  lastQa={lastQa}
                  onOpenCitation={handleOpenCitation}
                  onOpenSection={handleOpenSection}
                />
              </div>
            ) : null}
            {tab === 'learn' ? (
              <CoachLearn
                t={t}
                courses={data.courses}
                loading={loading}
                error={dataErrors.courses}
                onRetry={reloadAll}
                nav={nav}
                onNavigate={handleNavigate}
                onSectionLoaded={handleSectionLoaded}
                onAskSection={handleAskSection}
                onClipProgress={handleClipProgress}
              />
            ) : null}
            {tab === 'billing' ? (
              <CoachBilling
                t={t}
                billing={data.billing}
                loading={loading}
                error={dataErrors.billing}
                onRetry={reloadAll}
              />
            ) : null}
          </div>
        </>
      )}

      <Footer t={t} />
    </div>
  )
}
