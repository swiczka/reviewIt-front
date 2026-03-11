<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

type Review = {
  id: number
  value: number
  title: string
  content: string
  albumId: number
  appUserId: string
  createdAt: string
}

type TabId = 'reviews' | 'albums' | 'search' | 'profile'
type SortMode = 'newest' | 'oldest' | 'best' | 'worst'
type AlbumSummary = {
  albumId: number
  reviewsCount: number
  averageScore: number
  latestReviewAt: string
}
type ReviewCreatePayload = {
  title: string
  value: number
  content: string
  albumId: number
  appUserId: string
}

const reviews = ref<Review[]>([])
const isLoading = ref(false)
const error = ref('')
const sortMode = ref<SortMode>('newest')
const activeTab = ref<TabId>('reviews')
const isSubmitting = ref(false)
const submitError = ref('')
const isCreateModalOpen = ref(false)
const toast = ref<{ visible: boolean; message: string; type: 'success' | 'error' }>({
  visible: false,
  message: '',
  type: 'success',
})
let toastTimer: ReturnType<typeof setTimeout> | null = null
const newReview = ref<ReviewCreatePayload>({
  title: '',
  value: 8,
  content: '',
  albumId: 6651,
  appUserId: 'frontend-user',
})

const tabs: Array<{ id: TabId; label: string }> = [
  { id: 'reviews', label: 'Recenzje' },
  { id: 'albums', label: 'Albumy' },
  { id: 'search', label: 'Szukaj' },
  { id: 'profile', label: 'Profil' },
]

async function fetchReviews() {
  isLoading.value = true
  error.value = ''

  try {
    const response = await fetch('/api/Review')
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }

    reviews.value = await response.json()
  } catch (err) {
    error.value = 'Nie udalo sie pobrac recenzji.'
    console.error(err)
  } finally {
    isLoading.value = false
  }
}

async function submitReview() {
  submitError.value = ''

  const payload = {
    ...newReview.value,
    title: newReview.value.title.trim(),
    content: newReview.value.content.trim(),
    appUserId: newReview.value.appUserId.trim(),
  }

  if (!payload.title || !payload.content || !payload.appUserId || !payload.albumId) {
    submitError.value = 'Uzupelnij wszystkie pola formularza.'
    return
  }

  if (payload.content.length < 30) {
    submitError.value = 'Opinia musi miec minimum 30 znakow.'
    return
  }

  isSubmitting.value = true

  try {
    const response = await fetch('/api/Review', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    })

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }

    showToast('Opinia zostala dodana.', 'success')
    isCreateModalOpen.value = false
    newReview.value.title = ''
    newReview.value.content = ''
    newReview.value.value = 8
    sortMode.value = 'newest'
    await fetchReviews()
  } catch (err) {
    submitError.value = 'Nie udalo sie dodac opinii.'
    showToast('Nie udalo sie dodac opinii.', 'error')
    console.error(err)
  } finally {
    isSubmitting.value = false
  }
}

function showToast(message: string, type: 'success' | 'error') {
  if (toastTimer) {
    clearTimeout(toastTimer)
  }

  toast.value = {
    visible: true,
    message,
    type,
  }

  toastTimer = setTimeout(() => {
    toast.value.visible = false
  }, 2600)
}

function openCreateModalForAlbum(albumId: number) {
  newReview.value.albumId = albumId
  isCreateModalOpen.value = true
}

function formatDate(dateIso: string): string {
  return new Date(dateIso).toLocaleString('pl-PL')
}

function formatScore(score: number): string {
  return score.toFixed(1)
}

const sortedReviews = computed(() => {
  return [...reviews.value].sort((a, b) => {
    if (sortMode.value === 'best') {
      return b.value - a.value
    }
    if (sortMode.value === 'worst') {
      return a.value - b.value
    }

    const timeA = new Date(a.createdAt).getTime()
    const timeB = new Date(b.createdAt).getTime()
    return sortMode.value === 'newest' ? timeB - timeA : timeA - timeB
  })
})

const albumsSummary = computed<AlbumSummary[]>(() => {
  const grouped = new Map<number, Review[]>()

  for (const review of reviews.value) {
    const list = grouped.get(review.albumId) ?? []
    list.push(review)
    grouped.set(review.albumId, list)
  }

  return [...grouped.entries()]
    .map(([albumId, albumReviews]) => {
      const reviewsCount = albumReviews.length
      const total = albumReviews.reduce((acc, review) => acc + review.value, 0)
      const averageScore = total / reviewsCount
      const latestReviewAt = albumReviews
        .map((review) => review.createdAt)
        .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0]

      return {
        albumId,
        reviewsCount,
        averageScore,
        latestReviewAt,
      }
    })
    .sort((a, b) => b.averageScore - a.averageScore)
})

const albumOptions = computed(() => {
  return albumsSummary.value
    .map((album) => album.albumId)
    .sort((a, b) => a - b)
})

onMounted(fetchReviews)
</script>

<template>
  <div class="app-shell">
    <nav class="glass-nav">
      <div class="nav-row">
        <div class="brand">
          <img src="/record-logo.svg" alt="" class="logo" />
          <span>ReviewIT</span>
        </div>

        <div class="nav-tabs">
          <button
            v-for="tab in tabs"
            :key="tab.id"
            class="tab-btn"
            :class="{ active: activeTab === tab.id }"
            @click="activeTab = tab.id"
          >
            {{ tab.label }}
          </button>
        </div>
      </div>
    </nav>

    <main class="page">
      <template v-if="activeTab === 'reviews'">
        <header class="top-bar">
          <div class="top-bar-left">
            <h1>Recenzje</h1>
            <button class="primary-btn" type="button" @click="isCreateModalOpen = true">
              Dodaj opinie
            </button>
          </div>

          <div class="controls">
            <label for="sort">Sortuj</label>
            <select id="sort" v-model="sortMode">
              <option value="newest">Najnowsze</option>
              <option value="oldest">Najstarsze</option>
              <option value="best">Najlepsze</option>
              <option value="worst">Najsłabsze</option>
            </select>
          </div>
        </header>

        <section v-if="isLoading" class="state-card">Ladowanie...</section>
        <section v-else-if="error" class="state-card error">{{ error }}</section>
        <section v-else-if="reviews.length === 0" class="state-card">Brak recenzji.</section>

        <ul v-else class="review-list">
          <li v-for="review in sortedReviews" :key="review.id" class="review-card">
            <div class="card-header">
              <h2>{{ review.title }}</h2>
              <span class="rating-badge">{{ review.value }}/10</span>
            </div>
            <p>{{ review.content }}</p>
            <div class="meta">
              <span>albumId: {{ review.albumId }}</span>
              <span>user: {{ review.appUserId }}</span>
              <span>{{ formatDate(review.createdAt) }}</span>
            </div>
          </li>
        </ul>
      </template>

      <template v-else-if="activeTab === 'albums'">
        <header class="top-bar">
          <h1>Albumy</h1>
        </header>

        <section v-if="isLoading" class="state-card">Ladowanie...</section>
        <section v-else-if="error" class="state-card error">{{ error }}</section>
        <section v-else-if="albumsSummary.length === 0" class="state-card">Brak danych o albumach.</section>

        <ul v-else class="album-list">
          <li v-for="album in albumsSummary" :key="album.albumId" class="album-card">
            <img src="/record-logo.svg" alt="ReviewIT logo" class="album-cover" />

            <div class="album-header">
              <h2>Album #{{ album.albumId }}</h2>
              <span class="rating-badge">{{ formatScore(album.averageScore) }}/10</span>
            </div>

            <div class="meta">
              <span>Liczba recenzji: {{ album.reviewsCount }}</span>
              <span>Ostatnia recenzja: {{ formatDate(album.latestReviewAt) }}</span>
            </div>

            <div class="album-card-actions">
              <button
                class="primary-btn album-add-btn"
                type="button"
                @click="openCreateModalForAlbum(album.albumId)"
              >
                Dodaj recenzje
              </button>
            </div>
          </li>
        </ul>
      </template>

      <section v-else class="state-card">
        Tutaj potem cos bedzie - zakladka
        {{ tabs.find((tab) => tab.id === activeTab)?.label }}.
      </section>
    </main>

    <div v-if="isCreateModalOpen" class="modal-overlay" @click.self="isCreateModalOpen = false">
      <section class="modal-card">
        <h2>Dodaj opinie</h2>

        <form class="review-form" @submit.prevent="submitReview">
          <label>
            Tytul
            <input v-model="newReview.title" type="text" maxlength="100" placeholder="Np. Klasyk na lata" />
          </label>

          <div class="form-row">
            <label>
              Ocena (1-10)
              <input v-model.number="newReview.value" type="number" min="1" max="10" />
            </label>

            <label>
              Album ID
              <select v-model.number="newReview.albumId">
                <option v-for="albumId in albumOptions" :key="albumId" :value="albumId">
                  {{ albumId }}
                </option>
              </select>
            </label>

            <label>
              User ID
              <input v-model="newReview.appUserId" type="text" placeholder="frontend-user" />
            </label>
          </div>

          <label>
            Opinia
            <textarea
              v-model="newReview.content"
              rows="4"
              minlength="30"
              maxlength="10000"
              placeholder="Napisz co najmniej 30 znakow..."
            />
          </label>

          <div class="form-footer">
            <button class="secondary-btn" type="button" @click="isCreateModalOpen = false">Anuluj</button>
            <button class="primary-btn" type="submit" :disabled="isSubmitting || albumOptions.length === 0">
              {{ isSubmitting ? 'Dodawanie...' : 'Dodaj opinie' }}
            </button>
          </div>

          <p v-if="submitError" class="form-message error">{{ submitError }}</p>
        </form>
      </section>
    </div>

    <transition name="toast-fade">
      <div v-if="toast.visible" class="toast-popup" :class="toast.type">
        <strong>{{ toast.type === 'success' ? 'Sukces' : 'Blad' }}</strong>
        <span>{{ toast.message }}</span>
      </div>
    </transition>
  </div>
</template>
