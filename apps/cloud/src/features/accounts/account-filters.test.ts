import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountListItem } from '@trend-suite/contracts'
import {
  ACCOUNTS_PAGE_SIZE,
  clampPage,
  filterAccounts,
  pageCountOf,
  pageSlice,
  type AccountFilters,
} from './account-filters'

function item(overrides: Partial<AccountListItem> = {}): AccountListItem {
  return {
    id: 'usr_0123456789abcdef',
    username: 'xiaoming',
    role: 'student',
    status: 'active',
    displayName: '小明',
    phone: '13800138000',
    courseAccess: true,
    createdAt: '2026-11-08T01:30:00.000Z',
    balance: 13,
    consumed: 17,
    ...overrides,
  }
}

const ALL: AccountFilters = { status: 'all', access: 'all', role: 'all', query: '' }

test('无筛选时原样返回全部', () => {
  const items = [item(), item({ username: 'lihua' })]
  assert.equal(filterAccounts(items, ALL).length, 2)
})

test('账号状态维度：正常 / 已停用互不串台', () => {
  const items = [item(), item({ username: 'b', status: 'disabled' })]
  assert.deepEqual(
    filterAccounts(items, { ...ALL, status: 'active' }).map((i) => i.username),
    ['xiaoming'],
  )
  assert.deepEqual(
    filterAccounts(items, { ...ALL, status: 'disabled' }).map((i) => i.username),
    ['b'],
  )
})

test('课程权限维度只对学员生效', () => {
  const items = [
    item({ username: 'granted' }),
    item({ username: 'pending', courseAccess: false }),
    item({ username: 'teacher', role: 'producer' }),
  ]
  assert.deepEqual(
    filterAccounts(items, { ...ALL, access: 'not_granted' }).map((i) => i.username),
    ['pending'],
  )
  assert.deepEqual(
    filterAccounts(items, { ...ALL, access: 'granted' }).map((i) => i.username),
    ['granted'],
  )
})

test('已停用学员仍按课程权限命中（两个维度独立）', () => {
  const items = [item({ username: 'off', status: 'disabled', courseAccess: false })]
  assert.equal(filterAccounts(items, { ...ALL, access: 'not_granted' }).length, 1)
  assert.equal(filterAccounts(items, { ...ALL, status: 'active', access: 'not_granted' }).length, 0)
})

test('角色与关键词（用户名 / 显示名 / 手机号，忽略大小写与首尾空白）', () => {
  const items = [
    item({ username: 'xiaoming', displayName: '小明', phone: '13800138000' }),
    item({ username: 'zhoulaoshi', role: 'producer', displayName: '周老师', phone: null }),
  ]
  assert.deepEqual(
    filterAccounts(items, { ...ALL, role: 'producer' }).map((i) => i.username),
    ['zhoulaoshi'],
  )
  assert.deepEqual(
    filterAccounts(items, { ...ALL, query: '  ZHOU ' }).map((i) => i.username),
    ['zhoulaoshi'],
  )
  assert.deepEqual(
    filterAccounts(items, { ...ALL, query: '13800' }).map((i) => i.username),
    ['xiaoming'],
  )
  assert.deepEqual(
    filterAccounts(items, { ...ALL, query: '老师' }).map((i) => i.username),
    ['zhoulaoshi'],
  )
  assert.deepEqual(filterAccounts(items, { ...ALL, query: '查无此人' }), [])
})

test('分页：页数 / 夹取 / 切片', () => {
  assert.equal(ACCOUNTS_PAGE_SIZE, 20)
  assert.equal(pageCountOf(0), 1)
  assert.equal(pageCountOf(20), 1)
  assert.equal(pageCountOf(21), 2)
  assert.equal(clampPage(0, 3), 1)
  assert.equal(clampPage(9, 3), 3)
  const items = Array.from({ length: 45 }, (_, i) => i)
  assert.deepEqual(pageSlice(items, 1), items.slice(0, 20))
  assert.deepEqual(pageSlice(items, 3), items.slice(40, 45))
  assert.deepEqual(pageSlice(items, 99), items.slice(40, 45))
  assert.deepEqual(pageSlice(items, 2, 10), items.slice(10, 20))
})
