import { createRouter, createWebHistory } from 'vue-router'
import HomePage from '@/components/pages/about.vue'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      name: 'home',
      component: HomePage,
    },
    {
      path: '/Contacts',
      name: 'Contacts',
      component: () => import('@/components/pages/contacts.vue'),
    },
    {
      path: '/Projects',
      name: 'Projects',
      component: () => import('@/components/pages/projects.vue'),
    },
    {
      path: '/:catchAll(.*)',
      name: 'Not-Found',
      component: () => import('@/components/pages/notfound.vue'),
    },
  ],
})

export default router
