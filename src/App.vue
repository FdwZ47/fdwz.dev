<script setup lang="ts">
import { ref, watch } from 'vue'
import { RouterView, useRoute } from 'vue-router'
import Navbar from '@/components/pages/navbar.vue'
import Light from '@/components/extensions/lighter.vue'
import Manaflow from '@/components/extensions/manaflow.vue'

const route = useRoute()
const signatureIntroActive = ref(true)

watch(
  () => route.name,
  (routeName) => {
    if (routeName == null) return
    signatureIntroActive.value = routeName === 'home'
  },
  { immediate: true },
)

function handleSignatureIntroState(active: boolean) {
  if (route.name === 'home') {
    signatureIntroActive.value = active
  }
}
</script>

<template>
  <div class="container">
    <div class="grain-overlay"></div>
    <Light />
    <RouterView v-slot="{ Component }">
      <component
        :is="Component"
        v-if="route.name === 'home'"
        @signature-intro-state="handleSignatureIntroState"
      />
      <component :is="Component" v-else />
    </RouterView>
  </div>

  <div class="background"></div>

  <Navbar />

  <div class="ManaFlow">
    <Manaflow :paused="signatureIntroActive" />
  </div>
</template>
