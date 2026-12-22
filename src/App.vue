<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  apiFetch,
  authFetch,
  clearSession,
  configureAuth,
  formatApiError,
  loadSession,
  login,
  readApiErrorMessage,
  register,
  resolveUserNames,
  saveSession,
  sessionCanBanUser,
  sessionCanDeleteAnyComment,
  sessionIsAdmin,
  type AuthSession,
} from './auth'

function messageFromUnknownError(err: unknown, fallback: string): string {
  if (err instanceof TypeError) {
    return 'Brak polaczenia z serwerem. Sprawdz, czy API jest uruchomione i masz dostep do sieci.'
  }
  if (err instanceof Error && err.message) {
    return err.message
  }
  return fallback
}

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

type DiscogsMasterDetail = {
  id: number
  title: string
  year: number | null
  artists: string[]
  genres: string[]
  styles: string[]
  notes: string | null
  coverImage: string | null
  tracklist: { position: string; title: string; duration: string | null }[]
}

type ReviewCreatePayload = {
  title: string
  value: number | null
  content: string
  albumId: number
  appUserId: string
}

type CommentRead = {
  id: number
  content: string
  createdDate: string
  appUserId: string
  reviewId: number
}

type ProfileInfo = {
  id: string
  username: string
  email?: string | null
  roles?: string[]
}

type AdminUserRow = {
  id: string
  email: string
  username: string
  roles: string[]
  isBanned: boolean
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

const profileInfo = ref<ProfileInfo | null>(null)
const profileComments = ref<CommentRead[]>([])
const profileLoading = ref(false)
const profileError = ref('')

const adminUsers = ref<AdminUserRow[]>([])
const adminLoading = ref(false)
const adminError = ref('')
const adminSearchQuery = ref('')
const adminOnlyBanned = ref(false)

const filteredAdminUsers = computed(() => {
  let list = adminUsers.value
  if (adminOnlyBanned.value) {
    list = list.filter((u) => u.isBanned)
  }
  const q = adminSearchQuery.value.trim().toLowerCase()
  if (q) {
    list = list.filter(
      (u) => u.username.toLowerCase().includes(q) || u.email.toLowerCase().includes(q),
    )
  }
  return list
})

/** Id → nazwa z /api/Auth/users/resolve-names (review API nie zwraca username). */
const userNameById = ref<Record<string, string>>({})

async function loadUserNamesForIds(ids: string[]) {
  const need = [...new Set(ids.filter(Boolean))].filter((id) => !userNameById.value[id])
  if (need.length === 0) {
    return
  }
  const map = await resolveUserNames(need)
  userNameById.value = { ...userNameById.value, ...map }
}

function displayUserName(userId: string): string {
  if (profileInfo.value?.id === userId && profileInfo.value.username) {
    return profileInfo.value.username
  }
  return userNameById.value[userId] || 'Użytkownik'
}

const navUserLabel = computed(() => {
  const s = session.value
  if (!s) {
    return ''
  }
  if (profileInfo.value?.username) {
    return profileInfo.value.username
  }
  const cached = userNameById.value[s.userId]
  if (cached) {
    return cached
  }
  return s.email || 'Użytkownik'
})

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
    const response = await apiFetch(`/api/Search/discogs?${params}`)
    const discogsBody = await response.text()
    if (!response.ok) {
      throw new Error(formatApiError(response.status, discogsBody))
    }

    const data = JSON.parse(discogsBody) as DiscogsSearchResponse
    discogsItems.value = Array.isArray(data.items) ? data.items : []
    discogsMeta.value = {
      currentPage: data.currentPage,
      pageSize: data.pageSize,
      totalItems: data.totalItems,
      totalPages: data.totalPages,
    }
  } catch (err) {
    discogsError.value = messageFromUnknownError(err, 'Nie udalo sie pobrac wynikow z Discogs.')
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
  if (el.classList.contains('album-detail-cover')) {
    el.classList.add('album-detail-cover--fallback')
  }
}

function onAlbumCardCoverError(event: Event) {
  const el = event.target as HTMLImageElement
  el.src = '/record-logo.svg'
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
    const response = await apiFetch('/api/Review')
    if (!response.ok) {
      throw new Error(await readApiErrorMessage(response))
    }

    reviews.value = await response.json()
    void loadUserNamesForIds(reviews.value.map((r) => r.appUserId))
  } catch (err) {
    error.value = messageFromUnknownError(err, 'Nie udalo sie pobrac recenzji.')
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
      const msg = await readApiErrorMessage(response)
      submitError.value = msg
      showToast(msg, 'error')
      return
    }

    showToast('Opinia zostala dodana.', 'success')
    isCreateModalOpen.value = false
    newReview.value.title = ''
    newReview.value.content = ''
    newReview.value.value = null
    sortMode.value = 'newest'
    await fetchReviews()
    if (activeTab.value === 'profile') {
      void loadProfile()
    }
  } catch (err) {
    const msg = messageFromUnknownError(err, 'Nie udalo sie dodac opinii.')
    if (!submitError.value) {
      submitError.value = msg
    }
    showToast(submitError.value || msg, 'error')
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

const myReviews = computed(() => {
  const uid = session.value?.userId
  if (!uid) {
    return []
  }
  return [...reviews.value]
    .filter((r) => r.appUserId === uid)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
})

function reviewTitleForId(reviewId: number): string {
  const r = reviews.value.find((x) => x.id === reviewId)
  const t = r?.title?.trim()
  return t || `Recenzja #${reviewId}`
}

function rolesEqual(a: string[] | undefined, b: string[] | undefined): boolean {
  const aa = a ?? []
  const bb = b ?? []
  if (aa.length !== bb.length) {
    return false
  }
  return aa.every((x, i) => x === bb[i])
}

async function loadProfile() {
  const s = session.value
  if (!s) {
    profileInfo.value = null
    profileComments.value = []
    return
  }

  profileLoading.value = true
  profileError.value = ''
  try {
    const meRes = await authFetch('/api/Auth/me')
    if (!meRes.ok) {
      throw new Error(await readApiErrorMessage(meRes))
    }
    const me = (await meRes.json()) as ProfileInfo
    profileInfo.value = me
    if (me.id && me.username) {
      userNameById.value = { ...userNameById.value, [me.id]: me.username }
    }
    if (Array.isArray(me.roles) && !rolesEqual(s.roles, me.roles)) {
      const next: AuthSession = { ...s, roles: me.roles }
      session.value = next
      saveSession(next)
    }

    const cRes = await authFetch('/api/Comment/me')
    if (!cRes.ok) {
      throw new Error(await readApiErrorMessage(cRes))
    }
    const raw = (await cRes.json()) as unknown
    profileComments.value = Array.isArray(raw) ? (raw as CommentRead[]) : []
    void loadUserNamesForIds(profileComments.value.map((c) => c.appUserId))
  } catch (err) {
    profileError.value = messageFromUnknownError(err, 'Nie udalo sie zaladowac profilu.')
    console.error(err)
  } finally {
    profileLoading.value = false
  }
}

async function refreshMyComments() {
  if (!session.value) {
    return
  }
  try {
    const cRes = await authFetch('/api/Comment/me')
    if (!cRes.ok) {
      return
    }
    const raw = (await cRes.json()) as unknown
    profileComments.value = Array.isArray(raw) ? (raw as CommentRead[]) : []
  } catch {
    /* ignore */
  }
}

async function openReviewById(reviewId: number) {
  let rev: Review | undefined = reviews.value.find((r) => r.id === reviewId)
  if (!rev) {
    try {
      const res = await apiFetch(`/api/Review/${reviewId}`)
      if (!res.ok) {
        showToast('Nie znaleziono tej recenzji.', 'error')
        return
      }
      rev = (await res.json()) as Review
    } catch {
      showToast('Nie udalo sie otworzyc recenzji.', 'error')
      return
    }
  }
  activeTab.value = 'reviews'
  openReviewDetail(rev)
}

async function fetchAdminUsers() {
  if (!sessionCanBanUser(session.value)) {
    adminUsers.value = []
    return
  }
  adminLoading.value = true
  adminError.value = ''
  try {
    const r = await authFetch('/api/Admin/users')
    if (!r.ok) {
      throw new Error(await readApiErrorMessage(r))
    }
    const raw = (await r.json()) as unknown
    adminUsers.value = Array.isArray(raw) ? (raw as AdminUserRow[]) : []
  } catch (err) {
    adminError.value = messageFromUnknownError(err, 'Nie udalo sie pobrac listy uzytkownikow.')
    console.error(err)
  } finally {
    adminLoading.value = false
  }
}

async function adminAssignRole(userId: string, roleName: string) {
  const r = await authFetch(`/api/Admin/users/${encodeURIComponent(userId)}/roles`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roleName }),
  })
  if (!r.ok) {
    showToast(await readApiErrorMessage(r), 'error')
    return
  }
  showToast('Rola zostala przypisana.', 'success')
  await fetchAdminUsers()
}

async function adminRemoveRole(userId: string, roleName: string) {
  const r = await authFetch(
    `/api/Admin/users/${encodeURIComponent(userId)}/roles/${encodeURIComponent(roleName)}`,
    { method: 'DELETE' },
  )
  if (!r.ok) {
    showToast(await readApiErrorMessage(r), 'error')
    return
  }
  showToast('Rola zostala usunieta.', 'success')
  await fetchAdminUsers()
}

async function adminChangeBanStatus(userId: string, shouldBeBanned: boolean) {
  const r = await authFetch('/api/Auth/changeBanStatus', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, shouldBeBanned }),
  })
  if (!r.ok) {
    showToast(await readApiErrorMessage(r), 'error')
    return
  }
  showToast(shouldBeBanned ? 'Uzytkownik zostal zablokowany.' : 'Uzytkownik zostal odblokowany.', 'success')
  if (activeTab.value === 'profile' && sessionCanBanUser(session.value)) {
    await fetchAdminUsers()
  }
}

function rolesAvailableToAdd(user: AdminUserRow): string[] {
  return ['User', 'Moderator'].filter((r) => !user.roles.includes(r))
}

function onAdminSelectRole(user: AdminUserRow, event: Event) {
  const sel = event.target as HTMLSelectElement
  const v = sel.value
  if (!v) {
    return
  }
  void adminAssignRole(user.id, v).then(() => {
    sel.value = ''
  })
}

function roleLabel(role: string): string {
  switch (role) {
    case 'Admin':
      return 'Administrator'
    case 'Moderator':
      return 'Moderator'
    case 'User':
      return 'Uzytkownik'
    default:
      return role
  }
}

function canDeleteComment(c: CommentRead): boolean {
  const s = session.value
  if (!s) {
    return false
  }
  if (s.userId === c.appUserId) {
    return true
  }
  return sessionCanDeleteAnyComment(s)
}

const isDeletingCommentId = ref<number | null>(null)

async function deleteComment(commentId: number) {
  const c = reviewDetailComments.value.find((x) => x.id === commentId)
  if (!c || !canDeleteComment(c)) {
    return
  }
  isDeletingCommentId.value = commentId
  try {
    const r = await authFetch(`/api/Comment/${commentId}`, { method: 'DELETE' })
    if (!r.ok) {
      showToast(await readApiErrorMessage(r), 'error')
      return
    }
    reviewDetailComments.value = reviewDetailComments.value.filter((c) => c.id !== commentId)
    await refreshMyComments()
    showToast('Komentarz usuniety.', 'success')
  } finally {
    isDeletingCommentId.value = null
  }
}

watch([activeTab, () => session.value?.userId], () => {
  if (activeTab.value === 'profile' && session.value) {
    void loadProfile()
    if (sessionCanBanUser(session.value)) {
      void fetchAdminUsers()
    }
  }
})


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

const albumDetailAlbumId = ref<number | null>(null)
/** Ustawiane przy otwarciu z wyniku Discogs — wtedy w modalu widać dane z sieci. */
const albumDetailDiscogsItem = ref<DiscogsSearchItem | null>(null)

/** Szczegóły mastera z Discogs (ID = albumId w aplikacji). null = brak / błąd API. */
const discogsMasterById = ref<Record<number, DiscogsMasterDetail | null>>({})
const discogsMasterLoading = ref<Record<number, boolean>>({})

let albumsDiscogsPrefetchTimer: ReturnType<typeof setTimeout> | null = null

const albumDetailSummary = computed(() => {
  const id = albumDetailAlbumId.value
  if (id == null) {
    return null
  }
  return albumSummaryByAlbumId.value[id] ?? null
})

const albumDetailReviews = computed(() => {
  const id = albumDetailAlbumId.value
  if (id == null) {
    return []
  }
  return [...reviews.value]
    .filter((r) => r.albumId === id)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
})

const albumDetailMaster = computed(() => {
  const id = albumDetailAlbumId.value
  if (id == null) {
    return null
  }
  return discogsMasterById.value[id] ?? null
})

const albumDetailMasterLoading = computed(() => {
  const id = albumDetailAlbumId.value
  if (id == null) {
    return false
  }
  return Boolean(discogsMasterLoading.value[id])
})

const albumDetailCoverSrc = computed(() => {
  return (
    albumDetailDiscogsItem.value?.coverImage ??
    albumDetailMaster.value?.coverImage ??
    '/record-logo.svg'
  )
})

async function ensureDiscogsMaster(albumId: number) {
  if (albumId in discogsMasterById.value) {
    return
  }
  if (discogsMasterLoading.value[albumId]) {
    return
  }
  discogsMasterLoading.value = { ...discogsMasterLoading.value, [albumId]: true }
  try {
    const r = await apiFetch(`/api/Search/discogs/master/${albumId}`)
    if (!r.ok) {
      discogsMasterById.value = { ...discogsMasterById.value, [albumId]: null }
      return
    }
    const data = (await r.json()) as DiscogsMasterDetail
    discogsMasterById.value = { ...discogsMasterById.value, [albumId]: data }
  } catch {
    discogsMasterById.value = { ...discogsMasterById.value, [albumId]: null }
  } finally {
    const next = { ...discogsMasterLoading.value }
    delete next[albumId]
    discogsMasterLoading.value = next
  }
}

function albumCardTitle(album: AlbumSummary): string {
  return reviewAlbumTitle(album.albumId)
}

function reviewAlbumTitle(albumId: number): string {
  const m = discogsMasterById.value[albumId]
  if (m?.title) {
    return m.title
  }
  if (discogsMasterLoading.value[albumId]) {
    return 'Ladowanie tytulu…'
  }
  return `Album #${albumId}`
}

function reviewAlbumSubtitle(albumId: number): string {
  const m = discogsMasterById.value[albumId]
  if (!m) {
    return ''
  }
  const parts: string[] = []
  if (m.year != null) {
    parts.push(String(m.year))
  }
  if (m.artists.length > 0) {
    parts.push(m.artists.join(', '))
  }
  if (m.genres.length > 0) {
    parts.push(m.genres.slice(0, 3).join(' · '))
  } else if (m.styles.length > 0) {
    parts.push(m.styles.slice(0, 3).join(' · '))
  }
  return parts.join(' · ')
}

function reviewAlbumCoverSrc(albumId: number): string {
  return discogsMasterById.value[albumId]?.coverImage ?? '/record-logo.svg'
}

function albumCardSubtitle(album: AlbumSummary): string {
  return reviewAlbumSubtitle(album.albumId)
}

function masterMetaLine(master: DiscogsMasterDetail): string {
  const parts: string[] = []
  if (master.year != null) {
    parts.push(String(master.year))
  }
  if (master.artists.length > 0) {
    parts.push(master.artists.join(', '))
  }
  return parts.join(' · ')
}

function masterGenresStylesLine(master: DiscogsMasterDetail): string {
  const g = master.genres ?? []
  const s = master.styles ?? []
  const bits = [...g, ...s].filter(Boolean)
  return bits.slice(0, 8).join(' · ')
}

function openAlbumDetail(albumId: number) {
  albumDetailAlbumId.value = albumId
  albumDetailDiscogsItem.value = null
  void ensureDiscogsMaster(albumId)
}

function openAlbumDetailFromDiscogs(item: DiscogsSearchItem) {
  albumDetailAlbumId.value = item.id
  albumDetailDiscogsItem.value = item
  void ensureDiscogsMaster(item.id)
}

function closeAlbumDetail() {
  albumDetailAlbumId.value = null
  albumDetailDiscogsItem.value = null
}

watch(
  [activeTab, filteredAlbumsSummary],
  () => {
    if (albumsDiscogsPrefetchTimer) {
      clearTimeout(albumsDiscogsPrefetchTimer)
    }
    albumsDiscogsPrefetchTimer = setTimeout(() => {
      albumsDiscogsPrefetchTimer = null
      if (activeTab.value !== 'albums') {
        return
      }
      for (const album of filteredAlbumsSummary.value.slice(0, 28)) {
        const id = album.albumId
        if (!(id in discogsMasterById.value) && !discogsMasterLoading.value[id]) {
          void ensureDiscogsMaster(id)
        }
      }
    }, 450)
  },
  { flush: 'post' },
)

function openCreateModalFromAlbumDetail() {
  const id = albumDetailAlbumId.value
  if (id == null) {
    return
  }
  closeAlbumDetail()
  openCreateModal({ albumId: id })
}

const reviewDetailReview = ref<Review | null>(null)
const reviewDetailComments = ref<CommentRead[]>([])
const reviewDetailLoading = ref(false)
const reviewDetailError = ref('')
const newCommentContent = ref('')
const isCommentSubmitting = ref(false)
const commentSubmitError = ref('')

async function fetchCommentsForReview(reviewId: number) {
  reviewDetailLoading.value = true
  reviewDetailError.value = ''
  try {
    const response = await apiFetch(`/api/Comment/review/${reviewId}`)
    if (!response.ok) {
      throw new Error(await readApiErrorMessage(response))
    }
    const data = (await response.json()) as CommentRead[]
    reviewDetailComments.value = Array.isArray(data) ? data : []
    reviewDetailComments.value.sort(
      (a, b) => new Date(b.createdDate).getTime() - new Date(a.createdDate).getTime(),
    )
    const nameIds = reviewDetailComments.value.map((c) => c.appUserId)
    if (reviewDetailReview.value?.appUserId) {
      nameIds.push(reviewDetailReview.value.appUserId)
    }
    void loadUserNamesForIds(nameIds)
  } catch (err) {
    reviewDetailError.value = messageFromUnknownError(err, 'Nie udalo sie pobrac komentarzy.')
    reviewDetailComments.value = []
    console.error(err)
  } finally {
    reviewDetailLoading.value = false
  }
}

function openReviewDetail(review: Review) {
  reviewDetailReview.value = review
  newCommentContent.value = ''
  commentSubmitError.value = ''
  void loadUserNamesForIds([review.appUserId])
  void ensureDiscogsMaster(review.albumId)
  void fetchCommentsForReview(review.id)
}

function closeReviewDetail() {
  reviewDetailReview.value = null
  reviewDetailComments.value = []
  reviewDetailError.value = ''
  newCommentContent.value = ''
  commentSubmitError.value = ''
}

function goToProfileFromReviewDetail() {
  closeReviewDetail()
  activeTab.value = 'profile'
}

async function submitComment() {
  commentSubmitError.value = ''
  if (!session.value || !reviewDetailReview.value) {
    commentSubmitError.value = 'Musisz byc zalogowany.'
    return
  }
  const content = newCommentContent.value.trim()
  if (!content) {
    commentSubmitError.value = 'Wpisz tresc komentarza.'
    return
  }

  isCommentSubmitting.value = true
  try {
    const response = await authFetch('/api/Comment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content,
        appUserId: session.value.userId,
        reviewId: reviewDetailReview.value.id,
      }),
    })
    if (!response.ok) {
      const msg = await readApiErrorMessage(response)
      commentSubmitError.value = msg
      showToast(msg, 'error')
      return
    }
    newCommentContent.value = ''
    await fetchCommentsForReview(reviewDetailReview.value.id)
    await refreshMyComments()
    showToast('Komentarz dodany.', 'success')
  } catch (err) {
    const msg = messageFromUnknownError(err, 'Nie udalo sie dodac komentarza.')
    if (!commentSubmitError.value) {
      commentSubmitError.value = msg
    }
    showToast(commentSubmitError.value || msg, 'error')
    console.error(err)
  } finally {
    isCommentSubmitting.value = false
  }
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
  profileInfo.value = null
  profileComments.value = []
  profileError.value = ''
  adminUsers.value = []
  adminError.value = ''
  userNameById.value = {}
  showToast('Wylogowano.', 'success')
}

watch(
  reviews,
  (list) => {
    for (const id of new Set(list.map((r) => r.albumId))) {
      void ensureDiscogsMaster(id)
    }
  },
  { immediate: true },
)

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
            {{ navUserLabel }}
            <span v-if="session.isBanned" class="banned-badge">Zbanowany</span>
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
          <li
            v-for="review in sortedReviews"
            :key="review.id"
            class="review-card review-card--openable"
            role="button"
            tabindex="0"
            @click="openReviewDetail(review)"
            @keydown.enter.prevent="openReviewDetail(review)"
            @keydown.space.prevent="openReviewDetail(review)"
          >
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
            <div class="review-card-album">
              <img
                class="review-card-album-cover"
                :src="reviewAlbumCoverSrc(review.albumId)"
                alt=""
                loading="lazy"
                @error="onAlbumCardCoverError"
              />
              <div class="review-card-album-text">
                <p class="review-card-album-title">{{ reviewAlbumTitle(review.albumId) }}</p>
                <p v-if="reviewAlbumSubtitle(review.albumId)" class="review-card-album-sub">
                  {{ reviewAlbumSubtitle(review.albumId) }}
                </p>
              </div>
            </div>
            <p class="review-card-snippet">{{ review.content }}</p>
            <div class="meta">
              <span class="user-row">
                Uzytkownik: {{ displayUserName(review.appUserId) }}
                <button
                  v-if="sessionCanBanUser(session) && session?.userId !== review.appUserId"
                  type="button"
                  class="user-action-btn ban-btn"
                  title="Zablokuj uzytkownika"
                  @click.stop="adminChangeBanStatus(review.appUserId, true)"
                >
                  Ban
                </button>
              </span>
              <span>{{ formatDate(review.createdAt) }}</span>
            </div>
            <p class="review-card-hint">Kliknij karte, aby zobaczyc pelna opinie i dodac komentarz.</p>
            <div class="review-card-footer" @click.stop>
              <button
                type="button"
                class="secondary-btn review-card-skomentuj"
                @click="openReviewDetail(review)"
              >
                Skomentuj
              </button>
            </div>
          </li>
        </ul>
      </template>

      <template v-else-if="activeTab === 'albums'">
        <header class="top-bar top-bar--search">
          <div class="top-bar-left">
            <p class="eyebrow">Discogs</p>
            <h1>Albumy</h1>
          </div>
        </header>

        <div class="discogs-search-bar">
          <label class="discogs-search-label" for="discogs-q">
            <span class="discogs-search-icon" aria-hidden="true">⌕</span>
            <input
              id="discogs-q"
              v-model="discogsQuery"
              type="text"
              class="discogs-search-input"
              role="searchbox"
              aria-label="Szukaj w Discogs"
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
            <li
              v-for="item in discogsItems"
              :key="`${item.type}-${item.id}`"
              class="discogs-card discogs-card--openable"
              role="button"
              tabindex="0"
              @click="openAlbumDetailFromDiscogs(item)"
              @keydown.enter.prevent="openAlbumDetailFromDiscogs(item)"
              @keydown.space.prevent="openAlbumDetailFromDiscogs(item)"
            >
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
                <div class="discogs-card-actions" @click.stop>
                  <span class="discogs-id">ID: {{ item.id }}</span>
                  <div class="discogs-card-actions-btns">
                    <button
                      type="button"
                      class="primary-btn discogs-add-btn"
                      @click="openCreateModal({ albumId: item.id })"
                    >
                      Dodaj opinie
                    </button>
                  </div>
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
            <li
              v-for="album in filteredAlbumsSummary"
              :key="album.albumId"
              class="album-card album-card--openable"
              role="button"
              tabindex="0"
              @click="openAlbumDetail(album.albumId)"
              @keydown.enter.prevent="openAlbumDetail(album.albumId)"
              @keydown.space.prevent="openAlbumDetail(album.albumId)"
            >
              <img
                :src="discogsMasterById[album.albumId]?.coverImage || '/record-logo.svg'"
                alt=""
                class="album-cover"
                @error="onAlbumCardCoverError"
              />

              <div class="album-header">
                <h2>{{ albumCardTitle(album) }}</h2>
                <p v-if="albumCardSubtitle(album)" class="album-card-sub">
                  {{ albumCardSubtitle(album) }}
                </p>
              </div>

              <div class="meta album-meta-stats">
                <span>Liczba recenzji: <strong>{{ album.reviewsCount }}</strong></span>
                <span>Srednia ocena: <strong>{{ formatScore(album.averageScore) }}</strong>/10</span>
                <span>Ostatnia recenzja: {{ formatDate(album.latestReviewAt) }}</span>
              </div>

              <p class="album-card-hint">Kliknij karte, zeby zobaczyc recenzje.</p>

              <div class="album-card-actions" @click.stop>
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

        <template v-if="session">
          <p v-if="profileError" class="form-message error profile-banner-error">{{ profileError }}</p>

          <section class="profile-hero auth-card logged-in">
            <div class="profile-hero-head">
              <h2 class="profile-hero-title">Twoje konto</h2>
              <button class="secondary-btn" type="button" @click="handleLogout">Wyloguj</button>
            </div>

            <div v-if="profileLoading" class="profile-loading">Ladowanie danych…</div>

            <dl v-else class="profile-dl">
              <div class="profile-dl-row">
                <dt>Nazwa uzytkownika</dt>
                <dd>{{ profileInfo?.username || '—' }}</dd>
              </div>
              <div class="profile-dl-row">
                <dt>E-mail</dt>
                <dd>{{ profileInfo?.email || session.email || '—' }}</dd>
              </div>
              <div class="profile-dl-row">
                <dt>Identyfikator konta</dt>
                <dd><code class="profile-id-code">{{ session.userId }}</code></dd>
              </div>
              <div class="profile-dl-row profile-dl-row--roles">
                <dt>Role</dt>
                <dd>
                  <span
                    v-for="role in profileInfo?.roles ?? session.roles ?? []"
                    :key="role"
                    class="role-chip"
                    >{{ roleLabel(role) }}</span
                  >
                  <span
                    v-if="(profileInfo?.roles ?? session.roles ?? []).length === 0"
                    class="profile-empty-inline"
                    >—</span
                  >
                </dd>
              </div>
            </dl>
          </section>

          <div class="profile-activity">
            <section class="auth-card profile-card">
              <h3 class="profile-card-title">Twoje opinie</h3>
              <p v-if="myReviews.length === 0" class="profile-empty">Brak opinii — dodaj je w zakladce Recenzje lub Albumy.</p>
              <ul v-else class="profile-review-list">
                <li v-for="rev in myReviews" :key="rev.id" class="profile-review-item">
                  <div class="profile-review-main">
                    <span class="profile-review-score">{{ formatScore(rev.value) }}/10</span>
                    <span class="profile-review-title-text">{{ rev.title.trim() || 'Bez tytulu' }}</span>
                  </div>
                  <div class="profile-review-album-row">
                    <img
                      class="profile-review-album-thumb"
                      :src="reviewAlbumCoverSrc(rev.albumId)"
                      alt=""
                      loading="lazy"
                      @error="onAlbumCardCoverError"
                    />
                    <div class="profile-review-meta profile-review-meta--album">
                      <span class="profile-review-album-name">{{ reviewAlbumTitle(rev.albumId) }}</span>
                      <span v-if="reviewAlbumSubtitle(rev.albumId)" class="profile-review-album-sub">{{
                        reviewAlbumSubtitle(rev.albumId)
                      }}</span>
                      <span class="profile-review-album-date">{{ formatDate(rev.createdAt) }}</span>
                    </div>
                  </div>
                  <button type="button" class="link-like-btn profile-link-btn" @click="openReviewById(rev.id)">
                    Otworz recenzje
                  </button>
                </li>
              </ul>
            </section>

            <section class="auth-card profile-card">
              <h3 class="profile-card-title">Twoje komentarze</h3>
              <p v-if="profileComments.length === 0" class="profile-empty">Brak komentarzy pod cudzymi recenzjami.</p>
              <ul v-else class="profile-comment-list">
                <li v-for="c in profileComments" :key="c.id" class="profile-comment-item">
                  <p class="profile-comment-body">{{ c.content }}</p>
                  <p class="profile-review-meta">
                    Do: {{ reviewTitleForId(c.reviewId) }} · {{ formatDate(c.createdDate) }}
                  </p>
                  <button
                    type="button"
                    class="link-like-btn profile-link-btn"
                    @click="openReviewById(c.reviewId)"
                  >
                    Zobacz recenzje
                  </button>
                </li>
              </ul>
            </section>
          </div>

          <section v-if="sessionCanBanUser(session)" class="auth-card profile-card admin-panel">
            <h3 class="profile-card-title">
              {{ sessionIsAdmin(session) ? 'Administracja — role i blokady' : 'Moderacja — blokady uzytkownikow' }}
            </h3>
            <p class="profile-empty admin-panel-lead">
              <template v-if="sessionIsAdmin(session)">
                Jako administrator mozesz przypisywac role oraz blokowac/odblokowywac uzytkownikow.
              </template>
              <template v-else>
                Jako moderator mozesz odbanowywac uzytkownikow (oraz blokowac ich przy recenzjach).
              </template>
            </p>

            <div class="admin-toolbar">
              <div class="admin-toolbar-search">
                <input
                  v-model="adminSearchQuery"
                  type="text"
                  placeholder="Szukaj uzytkownika…"
                  class="admin-search-input"
                />
                <label class="admin-filter-check">
                  <input v-model="adminOnlyBanned" type="checkbox" />
                  Tylko zablokowani
                </label>
              </div>
              <button
                type="button"
                class="secondary-btn"
                :disabled="adminLoading"
                @click="fetchAdminUsers"
              >
                {{ adminLoading ? 'Ladowanie…' : 'Odswiez liste' }}
              </button>
            </div>

            <p v-if="adminError" class="form-message error">{{ adminError }}</p>

            <div v-if="filteredAdminUsers.length > 0" class="admin-table-wrap">
              <table class="admin-table">
                <thead>
                  <tr>
                    <th>E-mail</th>
                    <th>Nazwa</th>
                    <th v-if="sessionIsAdmin(session)">Role</th>
                    <th v-if="sessionIsAdmin(session)">Dodaj</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="u in filteredAdminUsers" :key="u.id">
                    <td>{{ u.email }}</td>
                    <td>{{ u.username }}</td>
                    <td v-if="sessionIsAdmin(session)">
                      <div class="admin-role-chips">
                        <span v-for="role in u.roles" :key="`${u.id}-${role}`" class="role-chip role-chip--row">
                          {{ roleLabel(role) }}
                          <button
                            type="button"
                            class="role-chip-remove"
                            :disabled="adminLoading"
                            :aria-label="`Usun role ${role}`"
                            @click="adminRemoveRole(u.id, role)"
                          >
                            ×
                          </button>
                        </span>
                      </div>
                    </td>
                    <td v-if="sessionIsAdmin(session)">
                      <select
                        v-if="rolesAvailableToAdd(u).length > 0"
                        class="admin-role-select"
                        :disabled="adminLoading"
                        @change="onAdminSelectRole(u, $event)"
                      >
                        <option value="">Dodaj role…</option>
                        <option v-for="r in rolesAvailableToAdd(u)" :key="r" :value="r">
                          {{ roleLabel(r) }}
                        </option>
                      </select>
                      <span v-else class="admin-all-roles">(wszystkie)</span>
                    </td>
                    <td>
                      <button
                        type="button"
                        class="admin-ban-toggle"
                        :class="{ 'is-banned': u.isBanned }"
                        :disabled="adminLoading"
                        @click="adminChangeBanStatus(u.id, !u.isBanned)"
                      >
                        {{ u.isBanned ? 'Zablokowany' : 'Aktywny' }}
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-else-if="!adminLoading" class="profile-empty">Brak uzytkownikow pasujacych do filtrow.</p>
          </section>
        </template>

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

    <div
      v-if="
        albumDetailAlbumId !== null &&
        (albumDetailSummary || albumDetailDiscogsItem)
      "
      class="modal-overlay album-detail-overlay"
      @click.self="closeAlbumDetail"
    >
      <section class="modal-card album-detail-sheet" @click.stop>
        <header class="album-detail-head">
          <div class="album-detail-head-text">
            <template v-if="albumDetailDiscogsItem">
              <p class="eyebrow">Discogs</p>
              <h2 class="album-detail-title">{{ albumDetailDiscogsItem.title }}</h2>
              <p class="album-detail-sub">
                <template v-if="albumDetailDiscogsItem.year">{{ albumDetailDiscogsItem.year }} · </template>
                {{ albumDetailDiscogsItem.type }}
                <template v-if="albumDetailDiscogsItem.country">
                  · {{ albumDetailDiscogsItem.country }}</template
                >
                · ID {{ albumDetailDiscogsItem.id }}
              </p>
              <p
                v-if="discogsGenreLabel(albumDetailDiscogsItem)"
                class="album-detail-genre"
              >
                {{ discogsGenreLabel(albumDetailDiscogsItem) }}
              </p>
              <p v-if="albumDetailSummary" class="album-detail-app-line">
                ReviewIT: {{ albumDetailSummary.reviewsCount }} recenzji · srednia
                {{ formatScore(albumDetailSummary.averageScore) }}/10
              </p>
              <p v-else class="album-detail-app-line album-detail-app-line--muted">
                Brak recenzji w ReviewIT — mozesz dodac pierwsza ponizej.
              </p>
            </template>
            <template v-else-if="albumDetailSummary">
              <p class="eyebrow">Album</p>
              <h2 class="album-detail-title">
                {{
                  albumDetailMaster?.title ||
                  (albumDetailMasterLoading ? 'Ładowanie…' : `Album #${albumDetailSummary.albumId}`)
                }}
              </h2>
              <p v-if="albumDetailMaster && masterMetaLine(albumDetailMaster)" class="album-detail-sub">
                {{ masterMetaLine(albumDetailMaster) }}
              </p>
              <p v-else-if="albumDetailMasterLoading && !albumDetailMaster" class="album-detail-sub album-detail-sub--muted">
                Pobieranie opisu z Discogs…
              </p>
              <p class="album-detail-sub">
                ReviewIT: {{ albumDetailSummary.reviewsCount }} recenzji · srednia
                {{ formatScore(albumDetailSummary.averageScore) }}/10
              </p>
            </template>
          </div>
          <button
            type="button"
            class="album-detail-close"
            aria-label="Zamknij"
            @click="closeAlbumDetail"
          >
            ×
          </button>
        </header>

        <div class="album-detail-hero">
          <img
            class="album-detail-cover"
            :class="{
              'album-detail-cover--discogs': Boolean(
                albumDetailDiscogsItem?.coverImage || albumDetailMaster?.coverImage,
              ),
            }"
            :src="albumDetailCoverSrc"
            alt=""
            @error="onDiscogsCoverError"
          />
        </div>

        <section
          v-if="albumDetailMaster && (albumDetailMaster.notes || albumDetailMaster.tracklist?.length || masterGenresStylesLine(albumDetailMaster))"
          class="album-detail-master-info"
        >
          <p v-if="masterGenresStylesLine(albumDetailMaster)" class="album-detail-genre album-detail-genre--master">
            {{ masterGenresStylesLine(albumDetailMaster) }}
          </p>
          <div v-if="albumDetailMaster.notes" class="album-detail-notes">
            <h3 class="album-detail-section-title">Opis</h3>
            <p class="album-detail-notes-body">{{ albumDetailMaster.notes }}</p>
          </div>
          <div v-if="albumDetailMaster.tracklist?.length" class="album-detail-tracklist-wrap">
            <h3 class="album-detail-section-title">Lista utworów</h3>
            <ol class="album-detail-tracklist">
              <li v-for="(tr, idx) in albumDetailMaster.tracklist" :key="`${tr.position}-${idx}`">
                <span v-if="tr.position" class="album-detail-track-pos">{{ tr.position }}</span>
                <span class="album-detail-track-title">{{ tr.title }}</span>
                <span v-if="tr.duration" class="album-detail-track-dur">{{ tr.duration }}</span>
              </li>
            </ol>
          </div>
        </section>

        <div class="album-detail-toolbar">
          <button type="button" class="primary-btn" @click="openCreateModalFromAlbumDetail">
            Dodaj opinie
          </button>
        </div>

        <ul v-if="albumDetailReviews.length > 0" class="album-detail-review-grid">
          <li
            v-for="rev in albumDetailReviews"
            :key="rev.id"
            class="album-detail-review-tile album-detail-review-tile--openable"
            role="button"
            tabindex="0"
            @click="openReviewDetail(rev)"
            @keydown.enter.prevent="openReviewDetail(rev)"
            @keydown.space.prevent="openReviewDetail(rev)"
          >
            <div class="album-detail-review-top">
              <h3 class="album-detail-review-title">{{ rev.title.trim() || 'Bez tytulu' }}</h3>
              <div class="rating-stars album-detail-stars" :aria-label="`Ocena ${rev.value} na 10`">
                <span
                  v-for="star in 5"
                  :key="`ad-${rev.id}-s${star}`"
                  class="star"
                  :class="getStarClass(star, rev.value)"
                >
                  ★
                </span>
              </div>
            </div>
            <p class="album-detail-review-text">{{ rev.content || '—' }}</p>
            <div class="album-detail-review-meta">
              <span>{{ formatDate(rev.createdAt) }}</span>
              <span class="album-detail-user-id" :title="displayUserName(rev.appUserId)">{{
                displayUserName(rev.appUserId)
              }}</span>
            </div>
          </li>
        </ul>
        <p v-else class="album-detail-empty">
          {{
            albumDetailDiscogsItem && !albumDetailSummary
              ? 'Jeszcze nikt nie dodal recenzji tego wydania w ReviewIT.'
              : 'Brak recenzji do wyswietlenia.'
          }}
        </p>
      </section>
    </div>

    <div
      v-if="reviewDetailReview"
      class="modal-overlay review-detail-overlay"
      @click.self="closeReviewDetail"
    >
      <section class="modal-card review-detail-sheet" @click.stop>
        <header class="review-detail-head">
          <div class="review-detail-head-text">
            <p class="eyebrow">Recenzja</p>
            <h2 class="review-detail-title">{{ reviewDetailReview.title || 'Bez tytulu' }}</h2>
            <div
              class="rating-stars review-detail-stars-big"
              :aria-label="`Ocena ${reviewDetailReview.value} na 10`"
            >
              <span
                v-for="star in 5"
                :key="`rd-${reviewDetailReview.id}-s${star}`"
                class="star"
                :class="getStarClass(star, reviewDetailReview.value)"
              >
                ★
              </span>
              <span class="review-detail-score-num">{{ reviewDetailReview.value }}/10</span>
            </div>
            <div
              class="review-detail-album"
              role="img"
              :aria-label="reviewAlbumTitle(reviewDetailReview.albumId)"
            >
              <img
                class="review-detail-album-cover"
                :src="reviewAlbumCoverSrc(reviewDetailReview.albumId)"
                alt=""
                @error="onAlbumCardCoverError"
              />
              <div class="review-detail-album-text">
                <p class="review-detail-album-title">{{ reviewAlbumTitle(reviewDetailReview.albumId) }}</p>
                <p
                  v-if="reviewAlbumSubtitle(reviewDetailReview.albumId)"
                  class="review-detail-album-sub"
                >
                  {{ reviewAlbumSubtitle(reviewDetailReview.albumId) }}
                </p>
              </div>
            </div>
            <div class="review-detail-meta">
              <span class="user-row">
                Uzytkownik: {{ displayUserName(reviewDetailReview.appUserId) }}
                <button
                  v-if="sessionCanBanUser(session) && session?.userId !== reviewDetailReview.appUserId"
                  type="button"
                  class="user-action-btn ban-btn"
                  title="Zablokuj uzytkownika"
                  @click="adminChangeBanStatus(reviewDetailReview.appUserId, true)"
                >
                  Ban
                </button>
              </span>
              <span>{{ formatDate(reviewDetailReview.createdAt) }}</span>
            </div>
          </div>
          <button
            type="button"
            class="album-detail-close"
            aria-label="Zamknij"
            @click="closeReviewDetail"
          >
            ×
          </button>
        </header>

        <div class="review-detail-content">
          {{ reviewDetailReview.content || '—' }}
        </div>

        <section class="review-detail-compose" aria-label="Dodaj komentarz pod opinia">
          <h3 class="review-detail-compose-title">Komentarz pod ta opinia</h3>
          <form
            v-if="session"
            class="review-detail-comment-form"
            @submit.prevent="submitComment"
          >
            <label class="review-detail-comment-label" for="new-comment">Twoja wiadomosc</label>
            <textarea
              id="new-comment"
              v-model="newCommentContent"
              class="review-detail-comment-input"
              rows="3"
              maxlength="4000"
              placeholder="Napisz komentarz pod opinia..."
            />
            <div class="review-detail-comment-actions">
              <button
                type="submit"
                class="primary-btn"
                :disabled="isCommentSubmitting || !newCommentContent.trim()"
              >
                {{ isCommentSubmitting ? 'Wysylanie…' : 'Opublikuj komentarz' }}
              </button>
            </div>
            <p v-if="commentSubmitError" class="form-message error">{{ commentSubmitError }}</p>
          </form>
          <p v-else class="review-detail-compose-login">
            <button type="button" class="link-like-btn" @click="goToProfileFromReviewDetail">
              Zaloguj sie
            </button>
            , zeby dodac komentarz pod ta opinia.
          </p>
        </section>

        <section class="review-detail-comments-section">
          <h3 class="review-detail-comments-title">Komentarze</h3>
          <p v-if="reviewDetailLoading" class="review-detail-comments-state">Ladowanie komentarzy…</p>
          <p v-else-if="reviewDetailError" class="review-detail-comments-state error">
            {{ reviewDetailError }}
          </p>
          <ul v-else-if="reviewDetailComments.length > 0" class="review-detail-comment-list">
            <li v-for="c in reviewDetailComments" :key="c.id" class="review-detail-comment">
              <div class="review-detail-comment-head">
                <span class="user-row">
                  <span class="review-detail-comment-user" :title="displayUserName(c.appUserId)">{{
                    displayUserName(c.appUserId)
                  }}</span>
                  <button
                    v-if="sessionCanBanUser(session) && session?.userId !== c.appUserId"
                    type="button"
                    class="user-action-btn ban-btn"
                    title="Zablokuj uzytkownika"
                    @click="adminChangeBanStatus(c.appUserId, true)"
                  >
                    Ban
                  </button>
                </span>
                <span class="review-detail-comment-date">{{ formatDate(c.createdDate) }}</span>
                <button
                  v-if="canDeleteComment(c)"
                  type="button"
                  class="review-detail-comment-delete"
                  :disabled="isDeletingCommentId === c.id"
                  @click="deleteComment(c.id)"
                >
                  {{ isDeletingCommentId === c.id ? '…' : 'Usun' }}
                </button>
              </div>
              <p class="review-detail-comment-body">{{ c.content }}</p>
            </li>
          </ul>
          <p v-else class="review-detail-comments-state">Brak komentarzy.</p>
        </section>
      </section>
    </div>

    <div v-if="isCreateModalOpen" class="modal-overlay review-create-overlay" @click.self="isCreateModalOpen = false">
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
