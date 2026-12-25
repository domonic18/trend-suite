import {
  accountListResponse,
  accountPasswordResetResponse,
  accountQuotaDetailResponse,
  createAccountResponse,
  loginResponse,
  logoutResponse,
  meResponse,
  quotaGrantResponse,
  updateAccountResponse,
  type AccountListResponse,
  type AccountQuotaDetailResponse,
  type AccountView,
  type CreateAccountRequest,
  type QuotaGrantRequest,
  type QuotaGrantResponse,
  type SessionUser,
  type UpdateAccountRequest,
} from '@trend-suite/contracts'
import { apiRequest } from '@/features/lib/http'
import { clearToken, setToken } from './session'

export async function login(username: string, password: string): Promise<SessionUser> {
  const data = await apiRequest<unknown>('/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  })
  const parsed = loginResponse.parse(data)
  setToken(parsed.token)
  return parsed.user
}

export async function me(): Promise<SessionUser> {
  const data = await apiRequest<unknown>('/v1/auth/me')
  return meResponse.parse(data).user
}

export async function logout(): Promise<void> {
  try {
    const data = await apiRequest<unknown>('/v1/auth/logout', { method: 'POST' })
    logoutResponse.parse(data)
  } finally {
    clearToken()
  }
}

// ---------------------------------------------------------------- 运营账号管理（/ops/accounts）

export async function listOpsAccounts(): Promise<AccountListResponse> {
  const data = await apiRequest<unknown>('/v1/ops/accounts')
  return accountListResponse.parse(data)
}

export async function createOpsAccount(input: CreateAccountRequest): Promise<AccountView> {
  const data = await apiRequest<unknown>('/v1/ops/accounts', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return createAccountResponse.parse(data).account
}

export async function updateOpsAccount(
  id: string,
  input: UpdateAccountRequest,
): Promise<AccountView> {
  const data = await apiRequest<unknown>(`/v1/ops/accounts/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
  return updateAccountResponse.parse(data).account
}

export async function resetOpsAccountPassword(id: string, password: string): Promise<void> {
  const data = await apiRequest<unknown>(`/v1/ops/accounts/${encodeURIComponent(id)}/password`, {
    method: 'POST',
    body: JSON.stringify({ password }),
  })
  accountPasswordResetResponse.parse(data)
}

export async function getOpsAccountQuota(id: string): Promise<AccountQuotaDetailResponse> {
  const data = await apiRequest<unknown>(`/v1/ops/accounts/${encodeURIComponent(id)}/quota`)
  return accountQuotaDetailResponse.parse(data)
}

export async function grantOpsQuota(
  id: string,
  input: QuotaGrantRequest,
): Promise<QuotaGrantResponse> {
  const data = await apiRequest<unknown>(`/v1/ops/accounts/${encodeURIComponent(id)}/quota`, {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return quotaGrantResponse.parse(data)
}
