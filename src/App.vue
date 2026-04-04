<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  authFetch,
  clearSession,
  configureAuth,
  loadSession,
  login,
  register,
  type AuthSession,
} from './auth'

type Review = {
  id: number
  value: number
  title: string
  content: string
  albumId: number
  appUserId: string
  createdAt: string
}

type TabId = 'reviews' | 'albums' | 'profile'
type SortMode = 'newest' | 'oldest' | 'best' | 'worst'
type AlbumSummary = {
  albumId: number
  reviewsCount: number
  averageScore: number
  latestReviewAt: string
}

type DiscogsSearchItem = {
  id: number
  title: string
  type: string
  year: number | null
  country: string | null
  genre: string[]
  coverImage: string | null
}

type DiscogsSearchResponse = {
  items: DiscogsSearchItem[]
  currentPage: number
  pageSize: number
  totalItems: number
  totalPages: number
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
const session = ref<AuthSession | null>(null)

configureAuth(
  () => session.value,
  (s) => {
    session.value = s
  },
)

const loginEmail = ref('')
const loginPassword = ref('')
const loginError = ref('')
const isLoginSubmitting = ref(false)

const registerEmail = ref('')
const registerUsername = ref('')
const registerPassword = ref('')
const registerConfirm = ref('')
const registerError = ref('')
const isRegisterSubmitting = ref(false)
const registerSuccess = ref('')

const newReview = ref<ReviewCreatePayload>({
  title: '',
  value: null,
  content: '',
  albumId: 6651,
  appUserId: '',
})

const tabs: Array<{ id: TabId; label: string }> = [
  { id: 'reviews', label: 'Recenzje' },
  { id: 'albums', label: 'Albumy' },
  { id: 'profile', label: 'Profil' },
]

const DISCOGS_PAGE_SIZE = 12
const discogsQuery = ref('')
const discogsPage = ref(1)
const discogsItems = ref<DiscogsSearchItem[]>([])
const discogsMeta = ref({
  currentPage: 1,
  pageSize: DISCOGS_PAGE_SIZE,
  totalItems: 0,
  totalPages: 0,
})
const discogsLoading = ref(false)
const discogsError = ref('')
let discogsDebounce: ReturnType<typeof setTimeout> | null = null

function scheduleDiscogsSearch() {
  if (discogsDebounce) {
    clearTimeout(discogsDebounce)
  }
  discogsDebounce = setTimeout(() => {
    void loadDiscogsSearch()
  }, 380)
}

watch(discogsQuery, () => {
  discogsPage.value = 1
  scheduleDiscogsSearch()
})

async function loadDiscogsSearch() {
  const q = discogsQuery.value.trim()
  if (q.length < 2) {
    discogsItems.value = []
    discogsMeta.value = {
      currentPage: 1,
      pageSize: DISCOGS_PAGE_SIZE,
      totalItems: 0,
      totalPages: 0,
    }
    discogsError.value = ''
    discogsLoading.value = false
    return
  }

  discogsLoading.value = true
  discogsError.value = ''

  try {
    const params = new URLSearchParams({
      q,
      page: String(discogsPage.value),
      pageSize: String(DISCOGS_PAGE_SIZE),
    })
    const response = await fetch(`/api/Search/discogs?${params}`)
    if (!response.ok) {
      let message = `Blad serwera (${response.status})`
      try {
        const body = (await response.json()) as { message?: string }
        if (body.message) {
          message = body.message
        }
      } catch {
        /* ignore */
      }
      throw new Error(message)
    }

    const data = (await response.json()) as DiscogsSearchResponse
    discogsItems.value = Array.isArray(data.items) ? data.items : []
    discogsMeta.value = {
      currentPage: data.currentPage,
      pageSize: data.pageSize,
      totalItems: data.totalItems,
      totalPages: data.totalPages,
    }
  } catch (err) {
    discogsError.value =
      err instanceof Error ? err.message : 'Nie udalo sie pobrac wynikow z Discogs.'
    discogsItems.value = []
    console.error(err)
  } finally {
    discogsLoading.value = false
  }
}

function goDiscogsPage(next: number) {
  const { totalPages } = discogsMeta.value
  if (next < 1 || (totalPages > 0 && next > totalPages)) {
    return
  }
  discogsPage.value = next
  void loadDiscogsSearch()
}

function onDiscogsCoverError(event: Event) {
  const el = event.target as HTMLImageElement
  el.src = '/record-logo.svg'
  el.classList.add('discogs-cover-img--fallback')
}

function discogsGenreLabel(item: DiscogsSearchItem): string {
  const g = item.genre
  if (!g || g.length === 0) {
    return ''
  }
  return g.slice(0, 3).join(' · ')
}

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

  if (!session.value) {
    submitError.value = 'Musisz byc zalogowany, zeby dodac opinie.'
    return
  }

  const payload = {
    ...newReview.value,
    value: newReview.value.value as number,
    title: newReview.value.title.trim(),
    content: newReview.value.content.trim(),
    appUserId: session.value.userId,
  }

  if (!canSubmitReview.value) {
    submitError.value = 'Uzupelnij wymagane pola: ocena i album.'
    return
  }

  isSubmitting.value = true

  try {
    const response = await authFetch('/api/Review', {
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
  if (!session.value) {
    showToast('Zaloguj sie, zeby dodac opinie.', 'error')
    activeTab.value = 'profile'
    return
  }

  submitError.value = ''
  modalHoverValue.value = 0
  newReview.value.value = options?.value ?? null
  newReview.value.appUserId = session.value.userId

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
      const sortedDates = albumReviews
        .map((review) => review.createdAt)
        .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())
      const latestReviewAt = sortedDates[0] ?? ''

      return {
        albumId,
        reviewsCount,
        averageScore,
        latestReviewAt,
      }
    })
    .sort((a, b) => b.averageScore - a.averageScore)
})

/** Ta sama fraza co w polu Discogs: dopasowanie podlancuchem do numeru albumId. */
const filteredAlbumsSummary = computed(() => {
  const q = discogsQuery.value.trim().toLowerCase()
  if (!q) {
    return albumsSummary.value
  }
  return albumsSummary.value.filter((album) =>
    String(album.albumId).toLowerCase().includes(q),
  )
})

const albumSummaryByAlbumId = computed(() => {
  const map: Record<number, AlbumSummary> = {}
  for (const a of albumsSummary.value) {
    map[a.albumId] = a
  }
  return map
})

function discogsLocalStatsCaption(albumId: number): string | null {
  const s = albumSummaryByAlbumId.value[albumId]
  if (!s) {
    return null
  }
  return `${s.reviewsCount} recenzji · srednia ${formatScore(s.averageScore)}/10`
}

const albumOptions = computed(() => {
  return albumsSummary.value
    .map((album) => album.albumId)
    .sort((a, b) => a - b)
})

/** Album IDs from recenzje plus biezacy wybor (np. z wyszukiwarki Discogs). */
const albumOptionsForModal = computed(() => {
  const ids = new Set<number>(albumOptions.value)
  const current = newReview.value.albumId
  if (Number.isFinite(current) && current > 0) {
    ids.add(current)
  }
  return [...ids].sort((a, b) => a - b)
})

const canSubmitReview = computed(() => {
  const rating = newReview.value.value
  const hasValidValue = rating != null && rating >= 1 && rating <= 10
  const hasAlbumId = Number.isFinite(newReview.value.albumId) && newReview.value.albumId > 0
  const loggedIn = Boolean(session.value)

  return hasValidValue && hasAlbumId && loggedIn
})

async function handleLogin() {
  loginError.value = ''
  isLoginSubmitting.value = true
  try {
    session.value = await login(loginEmail.value.trim(), loginPassword.value)
    loginPassword.value = ''
    showToast('Zalogowano.', 'success')
  } catch (err) {
    loginError.value = err instanceof Error ? err.message : 'Logowanie nie powiodlo sie.'
  } finally {
    isLoginSubmitting.value = false
  }
}

async function handleRegister() {
  registerError.value = ''
  registerSuccess.value = ''
  isRegisterSubmitting.value = true
  try {
    await register({
      email: registerEmail.value.trim(),
      username: registerUsername.value.trim(),
      password: registerPassword.value,
      confirmPassword: registerConfirm.value,
    })
    registerSuccess.value = 'Konto utworzone. Mozesz sie zalogowac.'
    registerPassword.value = ''
    registerConfirm.value = ''
  } catch (err) {
    registerError.value = err instanceof Error ? err.message : 'Rejestracja nie powiodla sie.'
  } finally {
    isRegisterSubmitting.value = false
  }
}

function handleLogout() {
  clearSession()
  session.value = null
  showToast('Wylogowano.', 'success')
}

onMounted(() => {
  session.value = loadSession()
  fetchReviews()
})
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
          <span v-if="session" class="nav-user" title="Zalogowany uzytkownik">
            {{ session.email || session.userId.slice(0, 8) + '…' }}
          </span>
          <button v-if="session" class="tab-btn ghost" type="button" @click="handleLogout">
            Wyloguj
          </button>
        </div>
      </div>
    </nav>

    <main class="page" :class="{ 'page--wide': activeTab === 'albums' }">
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
        <header class="top-bar top-bar--search">
          <div class="top-bar-left">
            <p class="eyebrow">Discogs</p>
            <h1>Albumy</h1>
            <p class="search-lead">
              Wyszukaj w Discogs (min. 2 znaki). Ponizej lista Twoich albumow — ta sama fraza
              filtruje je po <strong>numerze ID</strong> (fragment cyfr).
            </p>
          </div>
        </header>

        <div class="discogs-search-bar">
          <label class="discogs-search-label" for="discogs-q">
            <span class="discogs-search-icon" aria-hidden="true">⌕</span>
            <input
              id="discogs-q"
              v-model="discogsQuery"
              type="search"
              class="discogs-search-input"
              placeholder="Np. artist album, rok..."
              autocomplete="off"
              spellcheck="false"
            />
            <button
              v-show="discogsQuery.trim().length > 0"
              type="button"
              class="discogs-clear-x"
              aria-label="Wyczysc wyszukiwanie"
              @click="discogsQuery = ''"
            >
              ×
            </button>
          </label>
        </div>

        <template v-if="discogsQuery.trim().length >= 2">
          <section v-if="discogsLoading" class="state-card discogs-state">Szukam w Discogs…</section>
          <section v-else-if="discogsError" class="state-card error discogs-state">{{ discogsError }}</section>
          <section v-else-if="discogsItems.length === 0" class="state-card discogs-state">
            Brak wynikow dla tej frazy.
          </section>

          <template v-else>
          <p class="discogs-results-meta">
            Znaleziono
            <strong>{{ discogsMeta.totalItems }}</strong>
            {{ discogsMeta.totalItems === 1 ? 'wynik' : 'wynikow' }}
            <span v-if="discogsMeta.totalPages > 1" class="discogs-results-page-hint">
              · strona {{ discogsMeta.currentPage }} z {{ discogsMeta.totalPages }}
            </span>
          </p>

          <ul class="discogs-grid">
            <li v-for="item in discogsItems" :key="`${item.type}-${item.id}`" class="discogs-card">
              <div class="discogs-cover-wrap">
                <img
                  class="discogs-cover-img"
                  :src="item.coverImage || '/record-logo.svg'"
                  :alt="item.title"
                  loading="lazy"
                  @error="onDiscogsCoverError"
                />
              </div>
              <div class="discogs-card-body">
                <div class="discogs-card-badges">
                  <span class="discogs-badge discogs-badge--type">{{ item.type }}</span>
                  <span v-if="item.year" class="discogs-badge">{{ item.year }}</span>
                  <span v-if="item.country" class="discogs-badge discogs-badge--muted">{{
                    item.country
                  }}</span>
                </div>
                <h2 class="discogs-card-title">{{ item.title }}</h2>
                <p v-if="discogsGenreLabel(item)" class="discogs-card-genre">
                  {{ discogsGenreLabel(item) }}
                </p>
                <p v-if="discogsLocalStatsCaption(item.id)" class="discogs-app-stats">
                  <span class="discogs-app-stats-label">ReviewIT</span>
                  {{ discogsLocalStatsCaption(item.id) }}
                </p>
                <div class="discogs-card-actions">
                  <span class="discogs-id">ID: {{ item.id }}</span>
                  <button
                    type="button"
                    class="primary-btn discogs-add-btn"
                    @click="openCreateModal({ albumId: item.id })"
                  >
                    Dodaj opinie
                  </button>
                </div>
              </div>
            </li>
          </ul>

          <nav
            v-if="discogsMeta.totalPages > 1"
            class="discogs-pagination"
            aria-label="Stronicowanie wynikow"
          >
            <button
              type="button"
              class="secondary-btn"
              :disabled="discogsMeta.currentPage <= 1 || discogsLoading"
              @click="goDiscogsPage(discogsMeta.currentPage - 1)"
            >
              Poprzednia
            </button>
            <span class="discogs-page-indicator">
              {{ discogsMeta.currentPage }} / {{ discogsMeta.totalPages }}
            </span>
            <button
              type="button"
              class="secondary-btn"
              :disabled="discogsMeta.currentPage >= discogsMeta.totalPages || discogsLoading"
              @click="goDiscogsPage(discogsMeta.currentPage + 1)"
            >
              Nastepna
            </button>
          </nav>
          </template>
        </template>

        <section class="albums-library">
          <h2 class="albums-library-title">Albumy z recenzji</h2>
          <p v-if="discogsQuery.trim().length > 0" class="albums-library-filter-hint">
            Filtrowanie po ID:
            <code class="albums-filter-q">{{ discogsQuery.trim() }}</code>
            · {{ filteredAlbumsSummary.length }} z {{ albumsSummary.length }}
          </p>

          <section v-if="isLoading" class="state-card">Ladowanie...</section>
          <section v-else-if="error" class="state-card error">{{ error }}</section>
          <section v-else-if="albumsSummary.length === 0" class="state-card">
            Brak danych o albumach.
          </section>
          <section v-else-if="filteredAlbumsSummary.length === 0" class="state-card">
            Zadne albumy nie pasuja do tej frazy (szukamy po numerze ID).
          </section>

          <ul v-else class="album-list">
            <li v-for="album in filteredAlbumsSummary" :key="album.albumId" class="album-card">
              <img src="/record-logo.svg" alt="ReviewIT logo" class="album-cover" />

              <div class="album-header">
                <h2>Album #{{ album.albumId }}</h2>
              </div>

              <div class="meta album-meta-stats">
                <span>Liczba recenzji: <strong>{{ album.reviewsCount }}</strong></span>
                <span>Srednia ocena: <strong>{{ formatScore(album.averageScore) }}</strong>/10</span>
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
                    @focus="hoveredAlbumId = album.albumId; hoveredAlbumValue = star * 2"
                    @click="openCreateModalForAlbum(album.albumId, hoveredAlbumValue || star * 2)"
                  >
                    ★
                  </button>
                </div>
              </div>
            </li>
          </ul>
        </section>
      </template>

      <template v-else-if="activeTab === 'profile'">
        <header class="top-bar">
          <h1>Profil</h1>
        </header>

        <section v-if="session" class="auth-card logged-in">
          <p class="auth-lead">Jestes zalogowany jako <strong>{{ session.email }}</strong></p>
          <p class="auth-meta">ID konta: <code>{{ session.userId }}</code></p>
          <button class="secondary-btn" type="button" @click="handleLogout">Wyloguj</button>
        </section>

        <div v-else class="auth-grid">
          <section class="auth-card">
            <h2>Logowanie</h2>
            <form class="auth-form" @submit.prevent="handleLogin">
              <label>
                E-mail
                <input v-model="loginEmail" type="email" autocomplete="username" required />
              </label>
              <label>
                Haslo
                <input
                  v-model="loginPassword"
                  type="password"
                  autocomplete="current-password"
                  required
                />
              </label>
              <button
                class="primary-btn"
                type="submit"
                :disabled="isLoginSubmitting"
              >
                {{ isLoginSubmitting ? 'Logowanie…' : 'Zaloguj' }}
              </button>
              <p v-if="loginError" class="form-message error">{{ loginError }}</p>
            </form>
          </section>

          <section class="auth-card">
            <h2>Rejestracja</h2>
            <form class="auth-form" @submit.prevent="handleRegister">
              <label>
                E-mail
                <input v-model="registerEmail" type="email" autocomplete="email" required />
              </label>
              <label>
                Nazwa uzytkownika
                <input v-model="registerUsername" type="text" minlength="3" required />
              </label>
              <label>
                Haslo (min. 8 znakow)
                <input
                  v-model="registerPassword"
                  type="password"
                  autocomplete="new-password"
                  minlength="8"
                  required
                />
              </label>
              <label>
                Powtorz haslo
                <input
                  v-model="registerConfirm"
                  type="password"
                  autocomplete="new-password"
                  minlength="8"
                  required
                />
              </label>
              <button
                class="primary-btn"
                type="submit"
                :disabled="isRegisterSubmitting"
              >
                {{ isRegisterSubmitting ? 'Tworzenie konta…' : 'Zarejestruj' }}
              </button>
              <p v-if="registerError" class="form-message error">{{ registerError }}</p>
              <p v-if="registerSuccess" class="form-message success">{{ registerSuccess }}</p>
            </form>
          </section>
        </div>
      </template>

      <section v-else class="state-card">Nieznana zakladka.</section>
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
                <option v-for="albumId in albumOptionsForModal" :key="albumId" :value="albumId">
                  {{ albumId }}
                </option>
              </select>
            </label>

            <p v-if="session" class="form-account-hint">
              Konto: <strong>{{ session.email }}</strong>
            </p>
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
