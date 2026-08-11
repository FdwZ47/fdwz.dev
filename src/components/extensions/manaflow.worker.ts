/// <reference lib="webworker" />

import {
  createManaflowRenderer,
  type ManaflowRenderer,
} from './manaflowRenderer'

type InitMessage = {
  type: 'init'
  canvas: OffscreenCanvas
  width: number
  height: number
  pixelRatio: number
  paused: boolean
}

type ResizeMessage = {
  type: 'resize'
  width: number
  height: number
  pixelRatio: number
}

type ControlMessage = {
  type: 'pause' | 'resume' | 'destroy'
}

type WorkerMessage = InitMessage | ResizeMessage | ControlMessage

const workerScope = self as unknown as DedicatedWorkerGlobalScope
const QUALITY_WINDOW_MS = 2000
const QUALITY_RECOVERY_MS = 10_000
const MAX_FRAME_RATE = 60
const MIN_FRAME_RATE = 30

let canvas: OffscreenCanvas | null = null
let renderer: ManaflowRenderer | null = null
let cssWidth = 1
let cssHeight = 1
let pixelRatio = 1
let elapsedMs = 0
let paused = true
let destroyed = false
let animationHandle = 0
let animationUsesTimeout = false
let lastAnimationTimestamp = 0
let lastRenderedTimestamp = 0
let qualityTiers = [1]
let qualityIndex = 0
let targetFrameRate = MAX_FRAME_RATE
let qualityWindowStartedAt = 0
let sampledFrames = 0
let slowFrames = 0
let longFrames = 0
let stableDuration = 0

function postStatus(
  type: 'ready' | 'paused' | 'running' | 'context-lost' | 'error',
  message?: string,
) {
  workerScope.postMessage({ type, elapsedMs, message })
}

function createQualityTiers() {
  const ratio = Math.max(pixelRatio, 1)
  const candidates = [
    Math.min(ratio, 2),
    Math.min(ratio, 1.5),
    Math.min(ratio, 1),
  ]

  return candidates.filter(
    (candidate, index) => candidates.indexOf(candidate) === index,
  )
}

function resizeRenderer() {
  if (!renderer) return

  qualityTiers = createQualityTiers()
  qualityIndex = Math.min(qualityIndex, qualityTiers.length - 1)
  renderer.resize(cssWidth, cssHeight, qualityTiers[qualityIndex] ?? 1)
  renderer.render(elapsedMs)
}

function resetQualityWindow(resetRecovery = false) {
  qualityWindowStartedAt = 0
  sampledFrames = 0
  slowFrames = 0
  longFrames = 0
  if (resetRecovery) stableDuration = 0
}

function lowerQuality() {
  if (qualityIndex < qualityTiers.length - 1) {
    qualityIndex += 1
    resizeRenderer()
    return
  }

  targetFrameRate = MIN_FRAME_RATE
}

function raiseQuality() {
  if (targetFrameRate < MAX_FRAME_RATE) {
    targetFrameRate = MAX_FRAME_RATE
    return
  }

  if (qualityIndex > 0) {
    qualityIndex -= 1
    resizeRenderer()
  }
}

function sampleFrameHealth(timestamp: number, delta: number) {
  if (delta <= 0 || delta > 250) {
    resetQualityWindow(delta > 250)
    return
  }

  if (!qualityWindowStartedAt) qualityWindowStartedAt = timestamp
  sampledFrames += 1
  if (delta > 25) slowFrames += 1
  if (delta > 50) longFrames += 1

  const windowDuration = timestamp - qualityWindowStartedAt
  if (windowDuration < QUALITY_WINDOW_MS) return

  const missedFrameRatio = slowFrames / Math.max(sampledFrames, 1)
  const isUnhealthy = longFrames >= 3 || missedFrameRatio > 0.2

  if (isUnhealthy) {
    stableDuration = 0
    lowerQuality()
  } else {
    stableDuration += windowDuration
    if (stableDuration >= QUALITY_RECOVERY_MS) {
      raiseQuality()
      stableDuration = 0
    }
  }

  resetQualityWindow()
}

function cancelScheduledFrame() {
  if (!animationHandle) return

  if (animationUsesTimeout) {
    clearTimeout(animationHandle)
  } else {
    workerScope.cancelAnimationFrame(animationHandle)
  }
  animationHandle = 0
}

function scheduleFrame() {
  if (destroyed || paused || !renderer || animationHandle) return

  if (typeof workerScope.requestAnimationFrame === 'function') {
    animationUsesTimeout = false
    animationHandle = workerScope.requestAnimationFrame(animate)
    return
  }

  animationUsesTimeout = true
  animationHandle = setTimeout(
    () => animate(performance.now()),
    1000 / MAX_FRAME_RATE,
  ) as unknown as number
}

function animate(timestamp: number) {
  animationHandle = 0
  if (destroyed || paused || !renderer) return

  if (!lastAnimationTimestamp) lastAnimationTimestamp = timestamp
  const delta = timestamp - lastAnimationTimestamp
  lastAnimationTimestamp = timestamp
  elapsedMs += Math.max(0, delta)
  sampleFrameHealth(timestamp, delta)

  const renderInterval = 1000 / targetFrameRate
  if (!lastRenderedTimestamp || timestamp - lastRenderedTimestamp >= renderInterval - 1) {
    renderer.render(elapsedMs)
    lastRenderedTimestamp = timestamp
  }

  scheduleFrame()
}

function startAnimation() {
  if (destroyed || paused || !renderer) return

  lastAnimationTimestamp = 0
  lastRenderedTimestamp = 0
  resetQualityWindow(true)
  scheduleFrame()
}

function stopAnimation() {
  cancelScheduledFrame()
  lastAnimationTimestamp = 0
  lastRenderedTimestamp = 0
  resetQualityWindow(true)
  renderer?.render(elapsedMs)
  renderer?.finish()
}

function initializeRenderer() {
  if (!canvas || destroyed) return

  renderer?.destroy()
  renderer = null

  try {
    renderer = createManaflowRenderer(canvas)
    resizeRenderer()
    postStatus('ready')
    if (!paused) startAnimation()
  } catch (error) {
    postStatus('error', error instanceof Error ? error.message : String(error))
  }
}

function handleContextLost(event: Event) {
  event.preventDefault()
  stopAnimation()
  renderer = null
  postStatus('context-lost')
}

function handleContextRestored() {
  initializeRenderer()
}

workerScope.addEventListener('message', (event: MessageEvent<WorkerMessage>) => {
  const message = event.data

  if (message.type === 'init') {
    canvas = message.canvas
    cssWidth = Math.max(1, message.width)
    cssHeight = Math.max(1, message.height)
    pixelRatio = message.pixelRatio
    paused = message.paused
    canvas.addEventListener('webglcontextlost', handleContextLost)
    canvas.addEventListener('webglcontextrestored', handleContextRestored)
    canvas.addEventListener('contextlost', handleContextLost)
    canvas.addEventListener('contextrestored', handleContextRestored)
    initializeRenderer()
    return
  }

  if (message.type === 'resize') {
    cssWidth = Math.max(1, message.width)
    cssHeight = Math.max(1, message.height)
    pixelRatio = message.pixelRatio
    resizeRenderer()
    return
  }

  if (message.type === 'pause') {
    paused = true
    stopAnimation()
    postStatus('paused')
    return
  }

  if (message.type === 'resume') {
    paused = false
    startAnimation()
    postStatus('running')
    return
  }

  destroyed = true
  paused = true
  stopAnimation()
  renderer?.destroy()
  renderer = null
  workerScope.close()
})
