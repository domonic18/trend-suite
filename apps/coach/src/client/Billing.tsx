import React from 'react'
import type { StudentBillingSummaryResponse } from '@trend-suite/contracts'
import { errorText } from './errors.js'
import type { Translate } from './errors.js'
import { formatLocalTime } from './format.js'
import { ExternalLinkIcon, WalletIcon } from './icons.js'
import { ErrorPanel, LoadingLine } from './ui.js'

export function CoachBilling({
  t,
  billing,
  loading,
  error,
  onRetry,
}: {
  t: Translate
  billing: StudentBillingSummaryResponse | null
  loading: boolean
  error: unknown
  onRetry: () => void
}): React.ReactElement {
  return (
    <div className="tc-scroll">
      <div className="tc-sectionLead">
        <div>
          <h2>{t('billing.title')}</h2>
          <p>{t('billing.subtitle')}</p>
        </div>
      </div>

      {billing === null ? (
        error !== null && error !== undefined ? (
          <ErrorPanel
            title={t('error.list')}
            message={errorText(error, t)}
            actionLabel={t('action.retry')}
            onAction={onRetry}
          />
        ) : (
          <LoadingLine label={t('billing.reload')} />
        )
      ) : (
        <>
          {error !== null && error !== undefined ? (
            <ErrorPanel
              title={t('error.list')}
              message={errorText(error, t)}
              actionLabel={t('billing.reload')}
              onAction={onRetry}
            />
          ) : null}
          <section className="tc-billingHero">
            <p className="tc-billingLabel">
              <WalletIcon size={13} /> {t('billing.balance')}
            </p>
            <p className="tc-billingNum">
              {billing.balance}
              <small>{t('billing.unit')}</small>
            </p>
            {billing.rechargeUrl !== null ? (
              <div className="tc-actions">
                <a
                  className="tc-btn tc-btnPrimary tc-btnSmall"
                  href={billing.rechargeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t('billing.recharge')}
                  <ExternalLinkIcon size={13} />
                </a>
              </div>
            ) : null}
            <p className="tc-billingSub">{t('billing.subtitle')}</p>
          </section>

          <section className="tc-ledger">
            <h3>{t('billing.ledger')}</h3>
            {billing.ledger.length === 0 ? (
              <div className="tc-empty">{t('billing.empty')}</div>
            ) : (
              billing.ledger.map((entry) => (
                <div className="tc-ledgerRow" key={entry.id}>
                  <time className="tc-ledgerDate" dateTime={entry.createdAt}>
                    {formatLocalTime(entry.createdAt)}
                  </time>
                  <div className="tc-ledgerText">
                    <b>{entry.summary ?? t('billing.unknownSummary')}</b>
                    <span>{entry.reason}</span>
                  </div>
                  <span
                    className={`tc-ledgerDelta ${
                      entry.delta > 0 ? 'tc-ledgerDeltaPlus' : 'tc-ledgerDeltaMinus'
                    }`}
                  >
                    {t('billing.delta', {
                      delta: `${entry.delta > 0 ? '+' : ''}${entry.delta}`,
                    })}
                  </span>
                </div>
              ))
            )}
          </section>
          <p className="tc-infoNote">{t('billing.note')}</p>
          {loading ? <LoadingLine small label={t('billing.reload')} /> : null}
        </>
      )}
    </div>
  )
}

