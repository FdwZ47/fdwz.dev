<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { useRafFn } from '@vueuse/core'

type WaveLayer = {
  bottom: number
  height: number
  amplitude: number
  speed: number
  points: number
  svgHeight: number
}

const {
  paused = false,
  initialElapsedMs = 0,
} = defineProps<{
  paused?: boolean
  initialElapsedMs?: number
}>()

const waveLayers: WaveLayer[] = [
  {
    bottom: 100,
    height: 30,
    amplitude: 10,
    speed: 0.35,
    points: 4,
    svgHeight: 170,
  },
  {
    bottom: -20,
    height: 5,
    amplitude: 20,
    speed: 0.15,
    points: 4,
    svgHeight: 170,
  },
]

const starRings = Array.from({ length: 15 }, (_, index) => (index + 1) * 3.5)
const starMaskId = `star-trails-mask-${Math.random().toString(36).slice(2)}`
const starGlowMaskId = `star-trails-glow-mask-${Math.random().toString(36).slice(2)}`
const starGlowFilterId = `star-trails-glow-filter-${Math.random().toString(36).slice(2)}`
const starTrailsStyle = {
  '--star-animation-delay': `${-initialElapsedMs / 1000}s`,
  width: '2400px',
  height: '2400px',
}

let elapsed = initialElapsedMs
let lastTime = 0

function createWavePoints(layer: WaveLayer, width: number, step: number) {
  const points: Array<{ x: number; y: number }> = []
  const safePoints = Math.max(layer.points, 1)
  const scale = 100

  for (let index = 0; index <= safePoints; index++) {
    const x = (index / safePoints) * width
    const seed = (step + (index + (index % safePoints))) * layer.speed * scale
    const sine = Math.sin(seed / scale)
    const y = sine * sine * layer.amplitude + layer.height
    points.push({ x, y })
  }

  return points
}

function createWavePath(layer: WaveLayer, width: number, step: number) {
  const points = createWavePoints(layer, width, step)
  if (points.length < 2) return ''

  let path = `M ${points[0].x} ${points[0].y}`
  const initialControl = {
    x: (points[1].x - points[0].x) / 2,
    y: points[1].y - points[0].y + points[0].y + (points[1].y - points[0].y),
  }

  path += ` C ${initialControl.x} ${initialControl.y} ${initialControl.x} ${initialControl.y} ${points[1].x} ${points[1].y}`

  let previousControl = initialControl
  for (let index = 1; index < points.length - 1; index++) {
    const nextControl = {
      x: points[index].x - previousControl.x + points[index].x,
      y: points[index].y - previousControl.y + points[index].y,
    }
    path += ` C ${nextControl.x} ${nextControl.y} ${nextControl.x} ${nextControl.y} ${points[index + 1].x} ${points[index + 1].y}`
    previousControl = nextControl
  }

  path += ` L ${width} ${layer.svgHeight} L 0 ${layer.svgHeight} Z`
  return path
}

const initialStep = (elapsed * Math.PI) / 1000
const wavePaths = ref<string[]>(
  waveLayers.map((layer) => createWavePath(layer, 100, initialStep)),
)

const { pause, resume } = useRafFn(
  ({ timestamp }) => {
    if (!lastTime) lastTime = timestamp
    elapsed += timestamp - lastTime
    lastTime = timestamp

    const step = (elapsed * Math.PI) / 1000
    wavePaths.value = waveLayers.map((layer) => createWavePath(layer, 100, step))
  },
  { fpsLimit: 30, immediate: false },
)

watch(
  () => paused,
  (isPaused) => {
    lastTime = 0
    if (isPaused) {
      pause()
      return
    }
    resume()
  },
  { immediate: true },
)

onBeforeUnmount(pause)
</script>

<template>
  <div
    class="manaflow-svg-fallback"
    :class="{ 'manaflow-svg-fallback--paused': paused }"
  >
    <div class="star-trails" :style="starTrailsStyle">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
        <defs>
          <filter
            :id="starGlowFilterId"
            x="-30%"
            y="-30%"
            width="160%"
            height="160%"
            color-interpolation-filters="sRGB"
          >
            <feGaussianBlur in="SourceGraphic" stdDeviation="2.5" />
          </filter>
          <mask :id="starGlowMaskId">
            <circle
              v-for="radius in starRings"
              :key="`glow-${radius}`"
              :r="radius"
              cx="50"
              cy="50"
              fill="none"
              stroke="white"
              stroke-width="0.05"
            />
          </mask>
          <mask :id="starMaskId">
            <circle
              v-for="radius in starRings"
              :key="radius"
              :r="radius"
              cx="50"
              cy="50"
              fill="none"
              stroke="white"
              stroke-width="0.05"
              stroke-dasharray="100, 5"
            />
          </mask>
        </defs>
        <g
          class="star-trails-glow"
          :mask="`url(#${starGlowMaskId})`"
          :filter="`url(#${starGlowFilterId})`"
        >
          <circle r="70" cx="50" cy="50" />
        </g>
        <g :mask="`url(#${starMaskId})`">
          <circle r="70" cx="50" cy="50" />
        </g>
      </svg>
    </div>

    <svg
      v-for="(layer, index) in waveLayers"
      :key="index"
      :class="['wave-layer', index === 0 ? 'wave-layer--back' : 'wave-layer--front']"
      xmlns="http://www.w3.org/2000/svg"
      width="100%"
      :height="layer.svgHeight"
      viewBox="0 0 100 170"
      preserveAspectRatio="none"
      :style="{ bottom: `${layer.bottom}px` }"
    >
      <path :class="index === 0 ? 'wave-path-back' : 'wave-path-front'" :d="wavePaths[index]" />
    </svg>
  </div>
</template>

<style scoped lang="sass">
@use '@/assets/styles/_variables' as *

.manaflow-svg-fallback
  position: absolute
  inset: 0
  overflow: hidden

.manaflow-svg-fallback--paused
  .star-trails g circle
    animation-play-state: paused

.star-trails
  position: fixed
  bottom: 0
  left: 50%
  transform: translate(-50%, 50%)
  display: flex
  justify-content: center
  align-items: center
  overflow: hidden
  opacity: .7

  svg
    width: 100%
    height: 100%

  g.star-trails-glow
    fill: $branding-accent

  g
    fill: #525a85

    circle
      animation: star-rotate 15s linear var(--star-animation-delay, 0s) infinite
      transform-origin: center center
      mask-image: conic-gradient(from 0.38deg at 50% 50%, rgba(255, 255, 255, 0) 0deg, rgba(255, 255, 255, 0) 60deg, rgba(255, 255, 255, 0.25) 120deg, rgba(255, 255, 255, 0.5) 180deg, rgba(255, 255, 255, 0.25) 240deg, rgba(255, 255, 255, 0) 300deg, rgba(255, 255, 255, 0) 360deg)

.wave-layer
  position: absolute
  left: 0
  right: 0
  display: flex

.wave-layer--back
  filter: drop-shadow(0px -15px 10px $dark-sea)

.wave-layer--front
  filter: drop-shadow(0px -15px 10px $lighter-sea)

.wave-path-back
  fill: $dark-sea

.wave-path-front
  fill: $lighter-sea

@keyframes star-rotate
  100%
    transform: rotate(-360deg)

@media (prefers-reduced-motion: reduce)
  .star-trails g circle
    animation: none
</style>
