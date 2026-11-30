import { test } from 'node:test'
import assert from 'node:assert/strict'

import { dateKeyOf, todoAge } from '../automation/todo-view.js'

const NOW = new Date('2026-11-30T10:00:00+08:00')

test('日期键按本地时区', () => {
  assert.equal(dateKeyOf(NOW), '2026-11-30')
  assert.equal(dateKeyOf('not-a-date'), '')
})

test('到期倒计时：有到期日说还剩几天，没有日期只报已经持续几天', () => {
  assert.deepEqual(todoAge({ firstSeenAt: '2026-11-20T02:00:00Z', dueAt: '2026-12-02' }, NOW), {
    elapsedDays: 10,
    remainingDays: 2,
  })
  const open = todoAge({ firstSeenAt: '2026-11-01T02:00:00Z' }, NOW)
  assert.equal(open.elapsedDays, 29)
  assert.equal(open.remainingDays, undefined, '没有到期日就没有倒计时')
  assert.equal(todoAge({ dueAt: '2026-12-02' }, NOW), undefined, '没有首次提及时间就不报天数')
  assert.equal(todoAge({}, NOW), undefined)
  assert.equal(todoAge({ firstSeenAt: '2026-12-05T02:00:00Z' }, NOW).elapsedDays, 0, '首次提到晚于今天时不出现负数')
})
