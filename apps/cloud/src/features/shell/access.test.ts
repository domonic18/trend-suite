import { test } from 'node:test'
import assert from 'node:assert/strict'
import { accessFor, canEnterArea } from './access'

/**
 * 控制台分区：登录页公开，运营控制台与教师工作台各按角色口径，
 * 发布交接只对 operator / admin 开放（教师端需求 T18）。
 * 判错了会出现「教师看见运营菜单」或「运营被挡在门外」。
 */

test('accessFor：登录页公开，/ops/publish 走发布交接，/ops/accounts 走账号管理，/ops 走运营，其余走工作台', () => {
  assert.equal(accessFor('/login'), 'public')
  assert.equal(accessFor('/ops'), 'ops')
  assert.equal(accessFor('/ops/prompts'), 'ops')
  assert.equal(accessFor('/ops/publish'), 'ops-publish')
  assert.equal(accessFor('/ops/publish/courses'), 'ops-publish')
  assert.equal(accessFor('/ops/accounts'), 'ops-accounts')
  assert.equal(accessFor('/ops/accounts/usr_x'), 'ops-accounts')
  assert.equal(accessFor('/workbench'), 'workbench')
  assert.equal(accessFor('/workbench/courses/crs_1/plan'), 'workbench')
})

test('canEnterArea：工作台与运营台对 producer 及以上开放（运营台 producer 只读，写权限在 service 层）', () => {
  assert.equal(canEnterArea('public', 'student'), true)
  assert.equal(canEnterArea('workbench', 'producer'), true)
  assert.equal(canEnterArea('workbench', 'operator'), true)
  assert.equal(canEnterArea('workbench', 'admin'), true)
  assert.equal(canEnterArea('workbench', 'student'), false)

  assert.equal(canEnterArea('ops', 'producer'), true)
  assert.equal(canEnterArea('ops', 'operator'), true)
  assert.equal(canEnterArea('ops', 'admin'), true)
  assert.equal(canEnterArea('ops', 'student'), false)
})

test('canEnterArea：发布交接只对 operator / admin 开放（教师不可见）', () => {
  assert.equal(canEnterArea('ops-publish', 'producer'), false)
  assert.equal(canEnterArea('ops-publish', 'student'), false)
  assert.equal(canEnterArea('ops-publish', 'operator'), true)
  assert.equal(canEnterArea('ops-publish', 'admin'), true)
})

test('canEnterArea：账号管理只对 operator / admin 开放（教师不可见）', () => {
  assert.equal(canEnterArea('ops-accounts', 'producer'), false)
  assert.equal(canEnterArea('ops-accounts', 'student'), false)
  assert.equal(canEnterArea('ops-accounts', 'operator'), true)
  assert.equal(canEnterArea('ops-accounts', 'admin'), true)
})
