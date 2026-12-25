import assert from 'node:assert/strict'
import test, { describe } from 'node:test'

import {
  DEFAULT_FLOW_STAGES,
  getFlowConfig,
  getOrderedStages,
  getStageMode,
  isStageAuto,
  isStageEnabled,
  isStageRetryable,
  normalizeFlowStages,
  resetFlowConfigCacheForTests,
  setFlowConfigReaderForTests,
} from '../lib/flowConfig.js'
import {
  activeStageCountPhrase,
  describeApplicationFlow,
  numberedFlowStageDefs,
  numberedStageIndex,
  visibleFlowStageDefs,
} from '../src/lib/flowStages.js'

function ids(stages) {
  return stages.map((stage) => stage.id)
}

describe('edge config reader', { concurrency: false }, () => {
test('without EDGE_CONFIG the pipeline uses the code defaults', async () => {
  const previous = process.env.EDGE_CONFIG
  delete process.env.EDGE_CONFIG
  resetFlowConfigCacheForTests()
  setFlowConfigReaderForTests(async () => {
    throw new Error('should not read')
  })
  try {
    const config = await getFlowConfig()
    assert.equal(config.source, 'default')
    assert.deepEqual(ids(config.stages), ids(DEFAULT_FLOW_STAGES))
    assert.equal(isStageEnabled(config.stages, 'signup'), false)
    assert.equal(isStageEnabled(config.stages, 'payment'), false)
    assert.equal(getStageMode(config.stages, 'payment'), 'manual')
    assert.equal(isStageAuto(config.stages, 'payment'), false)
    assert.equal(isStageRetryable(config.stages, 'payment'), false)
    assert.equal(isStageAuto(config.stages, 'i94'), true)
    assert.equal(isStageAuto(config.stages, 'translation'), false)
    assert.equal(isStageRetryable(config.stages, 'filling'), false)
    assert.equal(isStageRetryable(config.stages, 'ds-160'), true)
  } finally {
    if (previous == null) delete process.env.EDGE_CONFIG
    else process.env.EDGE_CONFIG = previous
    setFlowConfigReaderForTests(null)
  }
})

test('Edge Config can reorder, disable, and switch auto, manual, and retryable', async () => {
  const previous = process.env.EDGE_CONFIG
  process.env.EDGE_CONFIG = 'https://edge-config.vercel.com/ecfg_test'
  let reads = 0
  setFlowConfigReaderForTests(async (key) => {
    reads += 1
    assert.equal(key, 'flowStages')
    return [
      { id: 'monday', enabled: true, mode: 'manual', retryable: false },
      { id: 'ds-160', enabled: false, mode: 'auto', retryable: true },
      { id: 'translation', enabled: true, mode: 'auto', retryable: true },
      { id: 'filling', enabled: true, mode: 'manual', retryable: true },
      { id: 'nope', enabled: true, mode: 'auto', retryable: true },
      { id: 'monday', enabled: false, mode: 'auto', retryable: true },
    ]
  })
  try {
    const first = await getFlowConfig()
    const second = await getFlowConfig()
    assert.equal(reads, 1)
    assert.equal(first.source, 'edge-config')
    assert.deepEqual(ids(first.stages), ['monday', 'ds-160', 'translation', 'filling', 'i94', 'signup', 'payment'])
    assert.equal(isStageEnabled(first.stages, 'payment'), false)
    assert.equal(getStageMode(first.stages, 'payment'), 'manual')
    assert.deepEqual(ids(second.stages), ids(first.stages))
    assert.equal(getStageMode(first.stages, 'monday'), 'manual')
    assert.equal(isStageRetryable(first.stages, 'monday'), false)
    assert.equal(isStageEnabled(first.stages, 'ds-160'), false)
    assert.equal(isStageRetryable(first.stages, 'ds-160'), false)
    assert.equal(isStageAuto(first.stages, 'translation'), true)
    assert.equal(isStageRetryable(first.stages, 'filling'), false)
    assert.equal(getStageMode(first.stages, 'filling'), 'manual')
    const i94 = first.stages.find((stage) => stage.id === 'i94')
    assert.equal(i94.enabled, true)
    assert.equal(i94.mode, 'auto')
    assert.equal(i94.retryable, true)
  } finally {
    if (previous == null) delete process.env.EDGE_CONFIG
    else process.env.EDGE_CONFIG = previous
    setFlowConfigReaderForTests(null)
  }
})

test('a malformed or partial Edge Config keeps every known stage', async () => {
  const previous = process.env.EDGE_CONFIG
  process.env.EDGE_CONFIG = 'https://edge-config.vercel.com/ecfg_test'
  setFlowConfigReaderForTests(async () => ({ flowStages: 'nope' }))
  try {
    const broken = await getFlowConfig()
    assert.equal(broken.source, 'default')
    assert.deepEqual(ids(broken.stages), ids(DEFAULT_FLOW_STAGES))
  } finally {
    setFlowConfigReaderForTests(null)
  }

  setFlowConfigReaderForTests(async () => [
    { id: 'signup', enabled: true, mode: 'auto', retryable: false },
    null,
    { id: 'translation', enabled: 'yes', mode: 'sometimes', retryable: 'no' },
  ])
  try {
    const partial = await getFlowConfig()
    assert.equal(partial.source, 'edge-config')
    assert.deepEqual(ids(partial.stages), ['signup', 'translation', 'filling', 'i94', 'ds-160', 'monday', 'payment'])
    assert.equal(isStageEnabled(partial.stages, 'payment'), false)
    assert.equal(getStageMode(partial.stages, 'payment'), 'manual')
    assert.equal(isStageEnabled(partial.stages, 'signup'), true)
    assert.equal(isStageAuto(partial.stages, 'signup'), true)
    assert.equal(isStageRetryable(partial.stages, 'signup'), false)
    const translation = partial.stages.find((stage) => stage.id === 'translation')
    assert.equal(translation.enabled, true)
    assert.equal(translation.mode, 'manual')
    assert.equal(translation.retryable, true)
    assert.equal(isStageEnabled(partial.stages, 'ds-160'), true)
  } finally {
    if (previous == null) delete process.env.EDGE_CONFIG
    else process.env.EDGE_CONFIG = previous
    setFlowConfigReaderForTests(null)
  }
})

test('a thrown Edge Config read falls back to the defaults', async () => {
  const previous = process.env.EDGE_CONFIG
  process.env.EDGE_CONFIG = 'https://edge-config.vercel.com/ecfg_test'
  setFlowConfigReaderForTests(async () => {
    throw new Error('down')
  })
  try {
    const config = await getFlowConfig()
    assert.equal(config.source, 'default')
    assert.equal(isStageEnabled(config.stages, 'monday'), true)
  } finally {
    if (previous == null) delete process.env.EDGE_CONFIG
    else process.env.EDGE_CONFIG = previous
    setFlowConfigReaderForTests(null)
  }
})
})

test('stage order and numbering follow a custom config and keep ds-160', () => {
  const config = normalizeFlowStages([
    { id: 'signup', enabled: true, mode: 'manual', retryable: true },
    { id: 'i94', enabled: false, mode: 'manual', retryable: true },
    { id: 'ds-160', enabled: true, mode: 'auto', retryable: false },
    { id: 'filling', enabled: true, mode: 'manual', retryable: true },
  ])
  assert.deepEqual(ids(getOrderedStages(config)), ['signup', 'i94', 'ds-160', 'filling', 'translation', 'monday', 'payment'])
  assert.deepEqual(ids(visibleFlowStageDefs(config)), ['signup', 'ds-160', 'filling', 'translation', 'monday'])
  assert.deepEqual(ids(numberedFlowStageDefs(config)), ['signup', 'ds-160', 'filling', 'translation', 'monday'])
  assert.equal(numberedStageIndex('i94', config), null)
  assert.equal(numberedStageIndex('ds-160', config), 2)
  assert.equal(numberedStageIndex('filling', config), 3)
  assert.equal(activeStageCountPhrase(config), 'חמישה שלבים פעילים')
  assert.equal(isStageRetryable(config, 'ds-160'), false)
  assert.equal(isStageRetryable(config, 'filling'), false)

  const flow = describeApplicationFlow(
    { fillStatus: 'finished_success', i94Status: 'finished_success', isComplete: true },
    { config },
  )
  assert.deepEqual(ids(flow.stages), ['signup', 'i94', 'ds-160', 'filling', 'translation', 'monday', 'payment'])
  assert.equal(flow.stages.find((stage) => stage.id === 'payment').state, 'disabled')
  assert.equal(flow.stages.find((stage) => stage.id === 'i94').state, 'disabled')
  assert.equal(flow.stages.find((stage) => stage.id === 'ds-160').state, 'done')
  assert.equal(flow.stages.find((stage) => stage.id === 'signup').state, 'current')
  assert.equal(flow.currentId, null)
})

test('an existing status on a disabled stage does not drop the other stages', () => {
  const config = normalizeFlowStages([
    { id: 'translation', enabled: false, mode: 'manual', retryable: true },
    { id: 'ds-160', enabled: true, mode: 'manual', retryable: true },
  ])
  const flow = describeApplicationFlow(
    {
      fillStatus: 'finished_failure',
      fillDetail: 'captcha',
      isComplete: true,
      translationFailed: true,
      translationDetail: 'timeout',
    },
    { config },
  )
  assert.equal(flow.stages.find((stage) => stage.id === 'translation').state, 'disabled')
  assert.equal(flow.stages.find((stage) => stage.id === 'ds-160').state, 'failed')
  assert.equal(flow.failed, true)
  assert.equal(flow.stages.length, 7)
  assert.equal(flow.stages.find((stage) => stage.id === 'payment').state, 'disabled')
})

test('live Edge Config without payment still appends a disabled manual payment stage', () => {
  const live = normalizeFlowStages([
    { enabled: true, id: 'filling', mode: 'manual', retryable: false },
    { enabled: true, id: 'i94', mode: 'auto', retryable: true },
    { enabled: true, id: 'translation', mode: 'manual', retryable: true },
    { enabled: true, id: 'ds-160', mode: 'manual', retryable: true },
    { enabled: true, id: 'monday', mode: 'auto', retryable: true },
    { enabled: true, id: 'signup', mode: 'manual', retryable: true },
  ])
  assert.deepEqual(ids(live), ['filling', 'i94', 'translation', 'ds-160', 'monday', 'signup', 'payment'])
  assert.equal(isStageEnabled(live, 'signup'), true)
  assert.equal(isStageEnabled(live, 'payment'), false)
  assert.equal(getStageMode(live, 'payment'), 'manual')
  assert.equal(isStageAuto(live, 'i94'), true)
  assert.equal(isStageAuto(live, 'monday'), true)
  const forcedAuto = normalizeFlowStages([
    { id: 'payment', enabled: true, mode: 'auto', retryable: true },
  ])
  assert.equal(getStageMode(forcedAuto, 'payment'), 'manual')
  assert.equal(isStageAuto(forcedAuto, 'payment'), false)
})
