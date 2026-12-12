import assert from 'node:assert/strict'
import test from 'node:test'
import { describePredicate, evaluatePredicate, readMetric, validatePredicate } from '../lib/watch/predicates.js'

test('a numeric predicate is accepted and normalized', () => {
  const result = validatePredicate({ metric: 'load1', op: '<=', value: 0.5, path: '/ignored' })
  assert.deepEqual(result, { ok: true, predicate: { metric: 'load1', path: '', op: '<=', value: 0.5 } })
  assert.deepEqual(validatePredicate({ metric: 'diskFreeRatio', path: '/scratch', op: '>', value: '0.2' }), {
    ok: true,
    predicate: { metric: 'diskFreeRatio', path: '/scratch', op: '>', value: 0.2 },
  })
})

test('a malformed predicate is refused with the reason', () => {
  assert.match(validatePredicate(undefined).error, /predicate object/)
  assert.match(validatePredicate({ metric: 'cpu', op: '<=', value: 1 }).error, /unknown metric cpu/)
  assert.match(validatePredicate({ metric: 'load1', op: '~=', value: 1 }).error, /unknown operator/)
  assert.match(validatePredicate({ metric: 'load1', op: '<=', value: 'busy' }).error, /finite number/)
  assert.match(validatePredicate({ metric: 'diskFreeBytes', op: '>=', value: 1 }).error, /absolute path/)
  assert.match(validatePredicate({ metric: 'diskFreeBytes', path: 'scratch', op: '>=', value: 1 }).error, /absolute path/)
  assert.match(validatePredicate({ metric: 'quotaState', op: '==', value: 1 }).error, /text value/)
  assert.match(validatePredicate({ metric: 'quotaState', op: '>', value: 'ok' }).error, /only supports ==/)
})

test('every numeric operator compares the observed value', () => {
  const metrics = { load1: 2, load5: 2, memFreeBytes: 1_000 }
  const cases = [
    ['>=', 2, true],
    ['>=', 3, false],
    ['>', 1, true],
    ['>', 2, false],
    ['<=', 2, true],
    ['<=', 1, false],
    ['<', 3, true],
    ['<', 2, false],
    ['==', 2, true],
    ['==', 2.5, false],
  ]
  for (const [op, value, met] of cases) {
    assert.equal(evaluatePredicate({ metric: 'load1', op, value }, metrics).met, met, `${op} ${value}`)
  }
  assert.equal(evaluatePredicate({ metric: 'memFreeBytes', op: '>=', value: 1_000 }, metrics).met, true)
})

test('a disk metric reads the entry for its own path', () => {
  const metrics = {
    disks: {
      '/scratch': { freeBytes: 5_000, freeRatio: 0.05 },
      '/home/username': { freeBytes: 900_000, freeRatio: 0.9 },
    },
  }
  assert.equal(evaluatePredicate({ metric: 'diskFreeBytes', path: '/scratch', op: '>=', value: 4_000 }, metrics).met, true)
  assert.equal(evaluatePredicate({ metric: 'diskFreeRatio', path: '/scratch', op: '>=', value: 0.1 }, metrics).met, false)
  assert.equal(evaluatePredicate({ metric: 'diskFreeRatio', path: '/home/username', op: '>=', value: 0.1 }, metrics).met, true)
  const missing = evaluatePredicate({ metric: 'diskFreeBytes', path: '/nope', op: '>=', value: 1 }, metrics)
  assert.equal(missing.met, false)
  assert.match(missing.reason, /was not reported/)
})

test('a metric the probe did not report can never satisfy a watch', () => {
  const absent = evaluatePredicate({ metric: 'quotaState', op: '==', value: 'ok' }, {})
  assert.equal(absent.met, false)
  assert.match(absent.reason, /quotaState was not reported/)
  assert.equal(evaluatePredicate({ metric: 'load1', op: '<=', value: 1 }, undefined).met, false)
  assert.equal(readMetric(undefined, { metric: 'load1' }), undefined)
})

test('a text metric only compares equal, and a number that is not a number fails', () => {
  assert.equal(evaluatePredicate({ metric: 'quotaState', op: '==', value: 'ok' }, { quotaState: 'ok' }).met, true)
  assert.equal(evaluatePredicate({ metric: 'quotaState', op: '==', value: 'ok' }, { quotaState: 'exceeded' }).met, false)
  const wrongOperator = evaluatePredicate({ metric: 'quotaState', op: '>', value: 'ok' }, { quotaState: 'ok' })
  assert.equal(wrongOperator.met, false)
  assert.match(wrongOperator.reason, /cannot compare text/)
  const notANumber = evaluatePredicate({ metric: 'load1', op: '<=', value: 1 }, { load1: 'busy' })
  assert.equal(notANumber.met, false)
  assert.match(notANumber.reason, /not a number/)
})

test('a condition reads as one line', () => {
  assert.equal(describePredicate({ metric: 'load1', op: '<=', value: 0.5 }), 'load1 <= 0.5')
  assert.equal(
    describePredicate({ metric: 'diskFreeBytes', path: '/scratch', op: '>=', value: 1_000 }),
    'diskFreeBytes on /scratch >= 1000',
  )
  assert.equal(describePredicate({ metric: 'quotaState', op: '==', value: 'ok' }), 'quotaState == "ok"')
  assert.equal(describePredicate(undefined), 'an unknown condition')
})
