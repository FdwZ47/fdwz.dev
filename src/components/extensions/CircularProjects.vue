<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import {
  onKeyStroke,
  useCycleList,
  useDocumentVisibility,
  useIntervalFn,
  usePreferredReducedMotion,
  useSwipe,
} from '@vueuse/core'

type Project = {
  title: string
  description: string
  date: string
  image: string
  avif: string
  link: string
}

const projects: Project[] = [
  {
    title: 'Lorik',
    description: 'Simple customizable cold theme for BetterDiscord',
    date: '2021 July',
    image: '/lorik.png',
    avif: '/lorik.avif',
    link: 'https://github.com/FdwZ47/Lorik',
  },
  {
    title: 'Rem (Re:Zero)',
    description: 'A fan-made Re:Zero-inspired BetterDiscord theme featuring Rem\'s colors and style',
    date: '2021 Oct',
    image: '/rem.png',
    avif: '/rem.avif',
    link: 'https://github.com/FdwZ47/Rem',
  },
  {
    title: 'Utilities Bot',
    description: 'Versatile Discord bot with moderation and utility commands',
    date: '2021 May',
    image: '/utibot.png',
    avif: '/utibot.avif',
    link: 'https://github.com/FdwZ47/utilities-Bot',
  },
  {
    title: 'UoN Cafe',
    description: 'Fully responsive, modern website for University of Nizwa students, built with Nuxt 4',
    date: '2025 Sept',
    image: '/uoncafe.png',
    avif: '/uoncafe.avif',
    link: 'https://uoncafe.org/',
  },
]

const carousel = useTemplateRef<HTMLElement>('carousel')
const isHovered = ref(false)
const hasFocusWithin = ref(false)
const autoplayStopped = ref(false)
const preferredMotion = usePreferredReducedMotion()
const documentVisibility = useDocumentVisibility()

const {
  state: activeProject,
  index: activeIndex,
  next,
  prev,
} = useCycleList(projects, { initialValue: projects[0] })

const { pause: pauseAutoplay, resume: resumeAutoplay } = useIntervalFn(
  () => next(),
  5000,
  { immediate: false },
)

const shouldAutoplay = computed(
  () =>
    !autoplayStopped.value &&
    !isHovered.value &&
    !hasFocusWithin.value &&
    preferredMotion.value !== 'reduce' &&
    documentVisibility.value === 'visible',
)

watch(
  shouldAutoplay,
  (enabled) => {
    if (enabled) {
      resumeAutoplay()
      return
    }

    pauseAutoplay()
  },
  { immediate: true },
)

function changeProject(direction: 'next' | 'previous') {
  autoplayStopped.value = true

  if (direction === 'next') {
    next()
    return
  }

  prev()
}

function handleFocusOut(event: FocusEvent) {
  hasFocusWithin.value = carousel.value?.contains(event.relatedTarget as Node | null) ?? false
}

function imagePosition(index: number) {
  const relativeIndex = (index - activeIndex.value + projects.length) % projects.length

  if (relativeIndex === 0) return 'active'
  if (relativeIndex === 1) return 'next'
  if (relativeIndex === projects.length - 1) return 'previous'
  return 'hidden'
}

function shouldLoadImage(index: number) {
  return imagePosition(index) !== 'hidden'
}

onKeyStroke(
  ['ArrowLeft', 'ArrowRight'],
  (event) => {
    event.preventDefault()
    changeProject(event.key === 'ArrowRight' ? 'next' : 'previous')
  },
  { target: carousel, dedupe: true },
)

useSwipe(carousel, {
  threshold: 50,
  onSwipeEnd: (_event, direction) => {
    if (direction === 'left') changeProject('next')
    if (direction === 'right') changeProject('previous')
  },
})
</script>

<template>
  <section
    ref="carousel"
    class="circular-projects"
    role="region"
    aria-roledescription="carousel"
    aria-label="Selected projects"
    tabindex="0"
    @mouseenter="isHovered = true"
    @mouseleave="isHovered = false"
    @focusin="hasFocusWithin = true"
    @focusout="handleFocusOut"
  >
    <div class="circular-projects__images" aria-hidden="true">
      <picture
        v-for="(project, projectIndex) in projects"
        :key="project.title"
        class="circular-projects__image"
        :class="`circular-projects__image--${imagePosition(projectIndex)}`"
      >
        <source
          v-if="shouldLoadImage(projectIndex)"
          :srcset="project.avif"
          type="image/avif"
        >
        <img
          v-if="shouldLoadImage(projectIndex)"
          :src="project.image"
          :alt="`${project.title} project preview`"
          width="640"
          height="400"
          decoding="async"
        >
      </picture>
    </div>

    <div class="circular-projects__content">
      <div class="circular-projects__copy-stage" aria-live="polite" aria-atomic="true">
        <Transition name="project-copy" mode="out-in">
          <div :key="activeProject.title" class="circular-projects__copy">
            <h1>
              <a :href="activeProject.link" target="_blank" rel="noopener noreferrer">
                {{ activeProject.title }}
                <!-- Icon from Lucide: https://github.com/lucide-icons/lucide/blob/main/LICENSE -->
                <svg class="circular-projects__link-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <g
                    fill="none"
                    stroke="currentColor"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                  >
                    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                  </g>
                </svg>
              </a>
            </h1>
            <p class="circular-projects__date">{{ activeProject.date }}</p>
            <p class="circular-projects__description">{{ activeProject.description }}</p>
            <span class="sr-only">Project {{ activeIndex + 1 }} of {{ projects.length }}</span>
          </div>
        </Transition>
      </div>

      <div class="circular-projects__controls">
        <button type="button" aria-label="Show previous project" @click="changeProject('previous')">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m15 18-6-6 6-6" />
          </svg>
        </button>
        <button type="button" aria-label="Show next project" @click="changeProject('next')">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m9 18 6-6-6-6" />
          </svg>
        </button>
      </div>

    </div>
  </section>
</template>
