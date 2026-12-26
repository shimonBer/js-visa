import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('the embassy failure reason sits under the failed signup stage, not only in a tooltip', () => {
  const pipeline = readFileSync(new URL('../src/FlowPipeline.jsx', import.meta.url), 'utf8')
  const landing = readFileSync(new URL('../src/FormLanding.jsx', import.meta.url), 'utf8')
  assert.match(pipeline, /function StageFailureReason/)
  assert.match(pipeline, /stage\.id !== 'signup' \|\| \(stage\.state !== 'failed' && stage\.state !== 'existing'\) \|\| !stage\.failureDetail/)
  assert.match(pipeline, /data-signup-failure/)
  assert.equal((pipeline.match(/<StageFailureReason stage=\{stage\}/g) || []).length, 3)
  assert.doesNotMatch(pipeline, /<SignupFailureNote/)
  assert.match(landing, /<FlowPipeline variant="compact" record=\{f\} config=\{flowStages\} \/>/)
})
