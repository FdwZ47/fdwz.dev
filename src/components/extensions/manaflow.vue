<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  useTemplateRef,
  watch,
} from 'vue'
import { useDocumentVisibility, usePreferredReducedMotion } from '@vueuse/core'
import ManaflowSvgFallback from './ManaflowSvgFallback.vue'
import {
  createManaflowRenderer,
  type ManaflowRenderer,
} from './manaflowRenderer'

const { paused = false } = defineProps<{
  paused?: boolean
}>()

const canvas = useTemplateRef<HTMLCanvasElement>('canvas')
const root = useTemplateRef<HTMLDivElement>('root')
const showFallback = ref(false)
const workerAnimationState = ref<'initializing' | 'paused' | 'running' | 'fallback'>(
  'initializing',
)
const documentVisibility = useDocumentVisibility()
const preferredMotion = usePreferredReducedMotion()
const shouldPause = computed(
  () => paused || documentVisibility.value !== 'visible' || preferredMotion.value === 'reduce',
)

const QUALITY_WINDOW_MS = 2000
const QUALITY_RECOVERY_MS = 10_000
const MAX_FRAME_RATE = 60
const MIN_FRAME_RATE = 30

let renderer: ManaflowRenderer | null = null
let renderingWorker: Worker | null = null
let canvasTransferred = false
let resizeObserver: ResizeObserver | null = null
let mounted = false
let animationFrame = 0
let elapsedMs = 0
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

function createQualityTiers() {
  const pixelRatio = Math.max(window.devicePixelRatio || 1, 1)
  const candidates = [
    Math.min(pixelRatio, 2),
    Math.min(pixelRatio, 1.5),
    Math.min(pixelRatio, 1),
  ]

  return candidates.filter(
    (candidate, index) => candidates.indexOf(candidate) === index,
  )
}

function resizeCanvas() {
  if (!root.value) return

  const bounds = root.value.getBoundingClientRect()
  const width = Math.max(1, bounds.width)
  const height = Math.max(1, bounds.height)

  if (renderingWorker) {
    renderingWorker.postMessage({
      type: 'resize',
      width,
      height,
      pixelRatio: window.devicePixelRatio || 1,
    })
    return
  }

  if (!renderer || canvasTransferred) return

  qualityTiers = createQualityTiers()
  qualityIndex = Math.min(qualityIndex, qualityTiers.length - 1)
  renderer.resize(
    width,
    height,
    qualityTiers[qualityIndex] ?? 1,
  )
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
    resizeCanvas()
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
    resizeCanvas()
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

function animate(timestamp: number) {
  if (!renderer || shouldPause.value) {
    animationFrame = 0
    return
  }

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

  animationFrame = requestAnimationFrame(animate)
}

function startAnimation() {
  if (!renderer || animationFrame || shouldPause.value) return

  lastAnimationTimestamp = 0
  lastRenderedTimestamp = 0
  resetQualityWindow(true)
  animationFrame = requestAnimationFrame(animate)
}

function stopAnimation() {
  if (animationFrame) cancelAnimationFrame(animationFrame)
  animationFrame = 0
  lastAnimationTimestamp = 0
  lastRenderedTimestamp = 0
  resetQualityWindow(true)
  renderer?.render(elapsedMs)
  renderer?.finish()
}

function initializeMainThreadRenderer() {
  if (!canvas.value) return

  renderer?.destroy()
  renderer = null

  try {
    renderer = createManaflowRenderer(canvas.value)
    showFallback.value = false
    workerAnimationState.value = shouldPause.value ? 'paused' : 'running'
    resizeCanvas()

    if (!shouldPause.value) startAnimation()
  } catch (error) {
    showFallback.value = true
    workerAnimationState.value = 'fallback'
    if (import.meta.env.DEV) {
      console.warn('[Manaflow] Falling back to SVG rendering.', error)
    }
  }
}

function handleWorkerMessage(event: MessageEvent<{
  type: 'ready' | 'paused' | 'running' | 'context-lost' | 'error'
  elapsedMs: number
  message?: string
}>) {
  elapsedMs = event.data.elapsedMs

  if (event.data.type === 'ready') {
    showFallback.value = false
    workerAnimationState.value = shouldPause.value ? 'paused' : 'running'
    return
  }

  if (event.data.type === 'paused' || event.data.type === 'running') {
    workerAnimationState.value = event.data.type
    return
  }

  showFallback.value = true
  workerAnimationState.value = 'fallback'
  if (event.data.type === 'error') {
    renderingWorker?.terminate()
    renderingWorker = null
    if (import.meta.env.DEV) {
      console.warn(
        '[Manaflow] Worker rendering failed; falling back to SVG.',
        event.data.message,
      )
    }
  }
}

function handleWorkerError(event: ErrorEvent) {
  showFallback.value = true
  workerAnimationState.value = 'fallback'
  renderingWorker?.terminate()
  renderingWorker = null
  if (import.meta.env.DEV) {
    console.warn('[Manaflow] Worker rendering failed; falling back to SVG.', event.error)
  }
}

function initializeWorkerRenderer() {
  if (!canvas.value || !root.value || typeof Worker === 'undefined') return false
  if (typeof canvas.value.transferControlToOffscreen !== 'function') return false

  let worker: Worker | null = null
  let transferred = false

  try {
    worker = new Worker(new URL('./manaflow.worker.ts', import.meta.url), {
      type: 'module',
    })
    worker.addEventListener('message', handleWorkerMessage)
    worker.addEventListener('error', handleWorkerError)

    const offscreenCanvas = canvas.value.transferControlToOffscreen()
    transferred = true
    canvasTransferred = true
    renderingWorker = worker

    const bounds = root.value.getBoundingClientRect()
    worker.postMessage(
      {
        type: 'init',
        canvas: offscreenCanvas,
        width: Math.max(1, bounds.width),
        height: Math.max(1, bounds.height),
        pixelRatio: window.devicePixelRatio || 1,
        paused: shouldPause.value,
      },
      [offscreenCanvas],
    )
    return true
  } catch (error) {
    worker?.terminate()
    renderingWorker = null

    if (transferred) {
      showFallback.value = true
      if (import.meta.env.DEV) {
        console.warn('[Manaflow] Worker rendering failed; falling back to SVG.', error)
      }
      return true
    }

    return false
  }
}

function handleContextLost(event: Event) {
  event.preventDefault()
  stopAnimation()
  renderer = null
  showFallback.value = true
  workerAnimationState.value = 'fallback'
}

function handleContextRestored() {
  initializeMainThreadRenderer()
}

function handleWindowResize() {
  resizeCanvas()
}

watch(shouldPause, (isPaused) => {
  if (!mounted) return

  if (renderingWorker) {
    renderingWorker.postMessage({ type: isPaused ? 'pause' : 'resume' })
    return
  }

  if (!renderer) return

  if (isPaused) {
    stopAnimation()
    workerAnimationState.value = 'paused'
    return
  }
  startAnimation()
  workerAnimationState.value = 'running'
})

onMounted(() => {
  mounted = true
  const workerStarted = initializeWorkerRenderer()

  if (!workerStarted) {
    canvas.value?.addEventListener('webglcontextlost', handleContextLost)
    canvas.value?.addEventListener('webglcontextrestored', handleContextRestored)
    initializeMainThreadRenderer()
  }

  if ('ResizeObserver' in window && root.value) {
    resizeObserver = new ResizeObserver(resizeCanvas)
    resizeObserver.observe(root.value)
  } else {
    window.addEventListener('resize', handleWindowResize)
  }
})

onBeforeUnmount(() => {
  mounted = false
  stopAnimation()
  resizeObserver?.disconnect()
  window.removeEventListener('resize', handleWindowResize)
  renderingWorker?.postMessage({ type: 'destroy' })
  renderingWorker?.terminate()
  renderingWorker = null

  if (!canvasTransferred) {
    canvas.value?.removeEventListener('webglcontextlost', handleContextLost)
    canvas.value?.removeEventListener('webglcontextrestored', handleContextRestored)
  }
  renderer?.destroy()
  renderer = null
})
</script>

<template>
  <div
    ref="root"
    class="manaflow-root"
    :class="{ 'manaflow-root--paused': shouldPause }"
    :data-animation-state="workerAnimationState"
    aria-hidden="true"
  >
    <canvas
      ref="canvas"
      class="manaflow-canvas"
      :class="{ 'manaflow-canvas--hidden': showFallback }"
    />
    <ManaflowSvgFallback
      v-if="showFallback"
      :paused="shouldPause"
      :initial-elapsed-ms="elapsedMs"
    />
  </div>
</template>

<style scoped lang="sass">
.manaflow-root
  position: absolute
  inset: 0
  overflow: hidden
  pointer-events: none

.manaflow-canvas
  position: absolute
  inset: 0
  display: block
  width: 100%
  height: 100%

.manaflow-canvas--hidden
  visibility: hidden
</style>
