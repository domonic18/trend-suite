import assert from 'node:assert/strict'
import test from 'node:test'
import { StudyStore } from '../src/host/study.js'

const section = {
  courseId: 'course-1',
  courseTitle: '趋势的阻尼运动',
  sectionId: '1-1',
  sectionTitle: '趋势的定义',
}

const otherSection = {
  courseId: 'course-1',
  courseTitle: '趋势的阻尼运动',
  sectionId: '1-2',
  sectionTitle: '阻尼运动的节奏',
}

test('StudyStore：课程面板写入的全局活动上下文对所有会话可见，会话自己的上下文优先', () => {
  const store = new StudyStore()
  assert.equal(store.getContext('ses_a'), undefined)

  store.setContext(undefined, section)
  assert.deepEqual(store.getContext('ses_a'), section, '没有会话上下文的会话回退到全局活动上下文')
  assert.deepEqual(store.getContext(undefined), section)
  assert.deepEqual(store.getContext('  '), section)

  store.setContext('ses_a', otherSection)
  assert.deepEqual(store.getContext('ses_a'), otherSection, '会话自己的上下文覆盖全局')
  assert.deepEqual(store.getContext('ses_b'), section, '其他会话仍读全局')

  store.setContext('ses_a', null)
  assert.deepEqual(store.getContext('ses_a'), section, '清掉会话上下文后回退到全局')
  assert.deepEqual(store.getState('ses_a'), {}, '会话状态只保留自身记录')

  store.setContext('', null)
  assert.equal(store.getContext('ses_a'), undefined, '清空全局活动上下文后不再回退')
})

test('StudyStore：全局活动上下文写入是拷贝，外部改动不影响已存结果', () => {
  const store = new StudyStore()
  const mutable = { ...section, sectionTitle: '原标题' }
  store.setContext(undefined, mutable)
  mutable.sectionTitle = '被改掉'
  assert.equal(store.getContext('ses_a')?.sectionTitle, '原标题')
  const read = store.getContext('ses_a')!
  read.sectionTitle = '再改掉'
  assert.equal(store.getContext('ses_a')?.sectionTitle, '原标题')
})
