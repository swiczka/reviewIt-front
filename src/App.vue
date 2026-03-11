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
  value: number | null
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
const modalHoverValue = ref(0)
const hoveredAlbumId = ref<number | null>(null)
const hoveredAlbumValue = ref(0)
const toast = ref<{ visible: boolean; message: string; type: 'success' | 'error' }>({
  visible: false,
  message: '',
  type: 'success',
})
let toastTimer: ReturnType<typeof setTimeout> | null = null
const newReview = ref<ReviewCreatePayload>({
  title: '',
  value: null,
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
    value: newReview.value.value as number,
    title: newReview.value.title.trim(),
    content: newReview.value.content.trim(),
    appUserId: newReview.value.appUserId.trim(),
  }

  if (!canSubmitReview.value) {
    submitError.value = 'Uzupelnij wymagane pola: ocena, album id, user id.'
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
    newReview.value.value = null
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

function openCreateModal(options?: { albumId?: number; value?: number | null }) {
  submitError.value = ''
  modalHoverValue.value = 0
  newReview.value.value = options?.value ?? null

  if (options?.albumId !== undefined) {
    newReview.value.albumId = options.albumId
  }

  isCreateModalOpen.value = true
}

function openCreateModalForAlbum(albumId: number, stars: number) {
  openCreateModal({
    albumId,
    value: stars,
  })
}

function getValueFromPointer(event: MouseEvent, starIndex: number): number {
  const target = event.currentTarget as HTMLElement
  const rect = target.getBoundingClientRect()
  const offsetX = event.clientX - rect.left
  const isLeftHalf = offsetX < rect.width / 2

  return starIndex * 2 - (isLeftHalf ? 1 : 0)
}

function setModalStars(event: MouseEvent, starIndex: number) {
  newReview.value.value = getValueFromPointer(event, starIndex)
}

function getModalStarClass(starIndex: number): 'full' | 'half' | 'empty' {
  if (modalHoverValue.value > 0) {
    return getStarClass(starIndex, modalHoverValue.value)
  }

  return getStarClass(starIndex, newReview.value.value ?? 0)
}

const displayedModalValue = computed(() => {
  return modalHoverValue.value > 0 ? modalHoverValue.value : (newReview.value.value ?? null)
})

function onAlbumStarHover(event: MouseEvent, albumId: number, starIndex: number) {
  hoveredAlbumId.value = albumId
  hoveredAlbumValue.value = getValueFromPointer(event, starIndex)
}

function clearAlbumStarHover() {
  hoveredAlbumId.value = null
  hoveredAlbumValue.value = 0
}

function getAlbumInputStarClass(albumId: number, starIndex: number): 'full' | 'half' | 'empty' {
  if (hoveredAlbumId.value !== albumId) {
    return 'empty'
  }

  return getStarClass(starIndex, hoveredAlbumValue.value)
}

function formatDate(dateIso: string): string {
  return new Date(dateIso).toLocaleString('pl-PL')
}

function formatScore(score: number): string {
  return score.toFixed(1)
}

function getStarClass(starIndex: number, value: number): 'full' | 'half' | 'empty' {
  const normalized = value / 2

  if (normalized >= starIndex) {
    return 'full'
  }
  if (normalized >= starIndex - 0.5) {
    return 'half'
  }
  return 'empty'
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

const canSubmitReview = computed(() => {
  const hasValidValue = newReview.value.value >= 1 && newReview.value.value <= 10
  const hasAlbumId = Number.isFinite(newReview.value.albumId) && newReview.value.albumId > 0
  const hasUserId = newReview.value.appUserId.trim().length > 0

  return hasValidValue && hasAlbumId && hasUserId && albumOptions.value.length > 0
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
            <button class="primary-btn" type="button" @click="openCreateModal()">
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
              <div class="rating-stars" :aria-label="`Ocena ${review.value} na 10`">
                <span
                  v-for="star in 5"
                  :key="star"
                  class="star"
                  :class="getStarClass(star, review.value)"
                >
                  ★
                </span>
              </div>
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
              <div class="album-rate-stars" @mouseleave="clearAlbumStarHover">
                <button
                  v-for="star in 5"
                  :key="`album-${album.albumId}-star-${star}`"
                  class="album-input-star"
                  type="button"
                  :class="getAlbumInputStarClass(album.albumId, star)"
                  :aria-label="`Ustaw ${star} gwiazdek i dodaj recenzje`"
                  @mousemove="onAlbumStarHover($event, album.albumId, star)"
                  @mouseenter="onAlbumStarHover($event, album.albumId, star)"
                  @focus="onAlbumStarHover($event, album.albumId, star)"
                  @click="openCreateModalForAlbum(album.albumId, hoveredAlbumValue || star * 2)"
                >
                  ★
                </button>
              </div>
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
              <span class="label-inline">Ocena <span class="required-mark">*</span></span>
              <div class="input-stars-row">
                <div class="input-stars" @mouseleave="modalHoverValue = 0">
                  <button
                    v-for="star in 5"
                    :key="`modal-star-${star}`"
                    class="input-star"
                    type="button"
                    :class="getModalStarClass(star)"
                    :aria-label="`Ustaw ${star} gwiazdek`"
                    @mousemove="modalHoverValue = getValueFromPointer($event, star)"
                    @mouseenter="modalHoverValue = getValueFromPointer($event, star)"
                    @focus="modalHoverValue = star * 2"
                    @click="setModalStars($event, star)"
                  >
                    ★
                  </button>
                </div>

                <span v-if="displayedModalValue !== null" class="score-preview">
                  {{ displayedModalValue }}/10
                </span>
              </div>
            </label>

            <label>
              <span class="label-inline">Album ID <span class="required-mark">*</span></span>
              <select v-model.number="newReview.albumId">
                <option v-for="albumId in albumOptions" :key="albumId" :value="albumId">
                  {{ albumId }}
                </option>
              </select>
            </label>

            <label>
              <span class="label-inline">User ID <span class="required-mark">*</span></span>
              <input v-model="newReview.appUserId" type="text" placeholder="frontend-user" />
            </label>
          </div>

          <label>
            Opinia
            <textarea
              v-model="newReview.content"
              rows="4"
              maxlength="10000"
              placeholder="Opcjonalnie: napisz opinie..."
            />
          </label>

          <div class="form-footer">
            <button class="secondary-btn" type="button" @click="isCreateModalOpen = false">Anuluj</button>
            <button
              class="primary-btn"
              :class="canSubmitReview && !isSubmitting ? 'enabled' : 'disabled'"
              type="submit"
              :disabled="isSubmitting || !canSubmitReview"
            >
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
