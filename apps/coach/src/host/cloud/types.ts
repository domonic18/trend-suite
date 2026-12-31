import type { StudentGrant } from '@trend-suite/contracts'

export interface CredentialRecordLike {
  kind?: string
  payload?: unknown
}

export interface CoachCredentialStore {
  readRecord(key: never): Promise<CredentialRecordLike | undefined>
  modifyRecord(
    key: never,
    mutate: (current: CredentialRecordLike | undefined) => Promise<CredentialRecordLike>,
  ): Promise<CredentialRecordLike | undefined>
  deleteRecord(key: never): Promise<void>
}

export interface CloudClientOptions {
  credentials: CoachCredentialStore
  baseUrl: string
  timeoutMs?: number
  deviceLabel?: string
  fetchImpl?: typeof fetch
  now?: () => number
}

export interface RawResponse {
  status: number
  ok: boolean
  text: string
}

export interface ResponseSchema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false }
}

export type { StudentGrant }
