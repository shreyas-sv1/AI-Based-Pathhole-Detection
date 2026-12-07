import assert from 'node:assert/strict'
import test from 'node:test'
import {
  normalizeImageResult,
  normalizePothole,
  normalizeSeverity,
  normalizeVideoResult,
} from '../src/api.js'

test('normalizes lowercase severity consistently for immediate image results', () => {
  const result = normalizeImageResult({
    severity: 'high',
    overall_severity: 'medium',
    detections: [{ severity: 'low', confidence: 0.8 }],
    pothole: { severity: 'high', detections: [{ severity: 'medium' }] },
  })

  assert.equal(result.severity, 'High')
  assert.equal(result.overall_severity, 'Medium')
  assert.equal(result.detections[0].severity, 'Low')
  assert.equal(result.pothole.detections[0].severity, 'Medium')
})

test('normalizes legacy status and does not invent a unique count for untracked video', () => {
  const report = normalizePothole({
    status: 'Resolved',
    mediaType: 'video',
    uniqueCountReliable: false,
    count: null,
    detections: [{ frame: 10, detections: [{ severity: 'high' }] }],
  })

  assert.equal(report.status, 'Repaired')
  assert.equal(report.detectionCount, null)
})

test('normalizes an unreliable persisted video count to null', () => {
  const report = normalizePothole({
    mediaType: 'video',
    count: null,
    countReliable: false,
    detections: [{ frame: 10, detections: [{ severity: 'high' }] }],
  })

  assert.equal(report.detectionCount, null)
})

test('normalizes video timeline severity and preserves explicit unavailable unique counts', () => {
  const result = normalizeVideoResult({
    max_severity: 'high',
    unique_count_reliable: false,
    unique_potholes_count: null,
    detections_timeline: [{ frame: 5, detections: [{ severity: 'medium' }] }],
  })

  assert.equal(normalizeSeverity(result.max_severity), 'High')
  assert.equal(result.detections_timeline[0].detections[0].severity, 'Medium')
  assert.equal(result.unique_potholes_count, null)
})
