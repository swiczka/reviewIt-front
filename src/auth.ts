/** Adres API, np. https://api.domena.me. Pusty = ten sam adres co front (lokalnie proxy Vite) */
const API_URL = import.meta.env.VITE_API_URL ?? ''

export function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(API_URL + path, init)
}

const STORAGE_KEY = 'reviewit_auth_session'

/** Seconds before JWT exp when we proactively refresh */
const REFRESH_LEEWAY_SEC = 120

export type AuthSession = {
  token: string
  userId: string
  email: string
  /** Nazwy ról z Identity (User, Moderator, Admin) */
  roles: string[]
  isBanned: boolean
}

type AuthResponseJson = {
  token?: string
  Token?: string
  id?: string
  Id?: string
  email?: string
  Email?: string
  roles?: string[]
  Roles?: string[]
  isBanned?: boolean
  IsBanned?: boolean
}

let sessionGetter: () => AuthSession | null = () => loadSession()
let sessionSetter: (s: AuthSession | null) => void = () => {}

export function configureAuth(
  get: () => AuthSession | null,
  set: (s: AuthSession | null) => void,
) {
  sessionGetter = get
  sessionSetter = set
}

function parseApiError(status: number, body: string): string {
  const trimmed = body.trim()
  if (!trimmed) return `HTTP ${status}`

  try {
    const json = JSON.parse(trimmed) as {
      title?: string
      Title?: string
      detail?: string
      Detail?: string
      message?: string
      Message?: string
      errors?: Record<string, string[]>
      Errors?: Record<string, string[]>
    }
    const title = json.title ?? json.Title
    const detail = json.detail ?? json.Detail
    const message = json.message ?? json.Message
    const errors = json.errors ?? json.Errors
    if (errors && typeof errors === 'object') {
      const parts = Object.entries(errors).flatMap(([k, v]) =>
        Array.isArray(v) ? v.map((m) => `${k}: ${m}`) : [],
      )
      if (parts.length) return parts.join('; ')
    }
    return (title ?? detail ?? message ?? trimmed).slice(0, 500)
  } catch {
    return trimmed.slice(0, 500)
  }
}

/**
 * Komunikaty dla logowania / rejestracji — bez treści z odpowiedzi API (nie zdradzają szczegółów).
 */
export function formatAuthFlowError(status: number): string {
  switch (status) {
    case 400:
      return 'Nie udało się wykonać operacji. Sprawdź dane i spróbuj ponownie.'
    case 401:
      return 'Nieprawidłowy e-mail lub hasło.'
    case 403:
      return 'Brak uprawnień do tej operacji.'
    case 409:
      return 'Konto z tym adresem e-mail lub nazwą użytkownika już istnieje.'
    default:
      return defaultMessageForHttpStatus(status)
  }
}

/** Domyślny komunikat po polsku, gdy API nie zwraca treści lub jest generyczna. */
export function defaultMessageForHttpStatus(status: number): string {
  switch (status) {
    case 400:
      return 'Nieprawidłowe żądanie. Sprawdź wprowadzone dane.'
    case 401:
      return 'Sesja wygasła lub nie jesteś zalogowany. Zaloguj się ponownie.'
    case 403:
      return 'Brak uprawnień do tej operacji.'
    case 404:
      return 'Nie znaleziono zasobu.'
    case 408:
      return 'Przekroczono czas oczekiwania na serwer.'
    case 409:
      return 'Konflikt danych (np. duplikat rekordu).'
    case 422:
      return 'Niepoprawne dane wejściowe.'
    case 429:
      return 'Zbyt wiele żądań. Spróbuj ponownie za chwilę.'
    default:
      if (status >= 500) {
        return 'Błąd serwera. Spróbuj ponownie później.'
      }
      if (status >= 400) {
        return `Żądanie nie powiodło się (kod ${status}).`
      }
      return `HTTP ${status}`
  }
}

/**
 * Łączy treść odpowiedzi API z sensownym komunikatem po polsku.
 * Gdy serwer zwraca pusty lub generyczny tekst, używa `defaultMessageForHttpStatus`.
 */
export function formatApiError(status: number, body: string): string {
  const parsed = parseApiError(status, body)
  const looksGeneric = parsed === `HTTP ${status}` || parsed.trim() === ''
  if (!looksGeneric) {
    return parsed
  }
  return defaultMessageForHttpStatus(status)
}

/** Czyta body odpowiedzi (zużywa strumień) i zwraca komunikat dla użytkownika. */
export async function readApiErrorMessage(response: Response): Promise<string> {
  const text = await response.text()
  return formatApiError(response.status, text)
}

export function loadSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<AuthSession>
    if (parsed?.token && parsed?.userId) {
      const rolesRaw = parsed.roles
      const roles = Array.isArray(rolesRaw) ? rolesRaw.filter((r): r is string => typeof r === 'string') : []
      return {
        token: parsed.token,
        userId: parsed.userId,
        email: parsed.email ?? '',
        roles,
        isBanned: Boolean(parsed.isBanned),
      }
    }
  } catch {
    /* ignore */
  }
  return null
}

export function saveSession(session: AuthSession): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session))
}

export function clearSession(): void {
  localStorage.removeItem(STORAGE_KEY)
}

function parseJwt(token: string): any {
  try {
    const parts = token.split('.')
    const payload = parts[1]
    if (parts.length !== 3 || !payload) return {}
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    return JSON.parse(atob(base64))
  } catch {
    return {}
  }
}

function normalizeAuthResponse(data: AuthResponseJson): AuthSession | null {
  const token = data.token ?? data.Token
  const id = data.id ?? data.Id
  const email = data.email ?? data.Email ?? ''
  const rawRoles = data.roles ?? data.Roles
  const roles = Array.isArray(rawRoles) ? rawRoles.filter((r): r is string => typeof r === 'string') : []

  if (!token || !id) return null

  let isBanned = data.isBanned ?? data.IsBanned
  if (isBanned === undefined) {
    const claims = parseJwt(token)
    // Claimy w JWT mogą mieć różne klucze (case-sensitive)
    const claimVal = claims.IsBanned ?? claims.isBanned ?? claims['http://schemas.microsoft.com/ws/2008/06/identity/claims/isbanned']
    if (claimVal !== undefined) {
      isBanned = String(claimVal).toLowerCase() === 'true' || claimVal === true
    }
  }

  return { token, userId: id, email, roles, isBanned: Boolean(isBanned) }
}

export function sessionHasRole(session: AuthSession | null, role: string): boolean {
  return Boolean(session?.roles?.includes(role))
}

export function sessionCanDeleteAnyComment(session: AuthSession | null): boolean {
  return sessionHasRole(session, 'Admin') || sessionHasRole(session, 'Moderator')
}

export function sessionIsAdmin(session: AuthSession | null): boolean {
  return sessionHasRole(session, 'Admin')
}

export function sessionCanBanUser(session: AuthSession | null): boolean {
  return sessionHasRole(session, 'Admin') || sessionHasRole(session, 'Moderator')
}

function getJwtExpMs(token: string): number | null {
  try {
    const parts = token.split('.')
    const payload = parts[1]
    if (parts.length !== 3 || !payload) return null
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const json = JSON.parse(atob(base64)) as { exp?: number }
    if (typeof json.exp !== 'number') return null
    return json.exp * 1000
  } catch {
    return null
  }
}

function shouldRefreshAccessToken(token: string): boolean {
  const expMs = getJwtExpMs(token)
  if (expMs === null) return false
  return Date.now() >= expMs - REFRESH_LEEWAY_SEC * 1000
}

let refreshInFlight: Promise<AuthSession | null> | null = null

async function refreshAccessToken(session: AuthSession): Promise<AuthSession | null> {
  const response = await apiFetch('/api/Auth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ token: session.token }),
  })

  const text = await response.text()

  if (!response.ok) {
    clearSession()
    sessionSetter(null)
    return null
  }

  let data: AuthResponseJson
  try {
    data = JSON.parse(text) as AuthResponseJson
  } catch {
    clearSession()
    sessionSetter(null)
    return null
  }

  const next = normalizeAuthResponse(data)
  if (!next) {
    clearSession()
    sessionSetter(null)
    return null
  }

  saveSession(next)
  sessionSetter(next)
  return next
}

async function refreshWithLock(session: AuthSession): Promise<AuthSession | null> {
  if (refreshInFlight) {
    return refreshInFlight
  }
  refreshInFlight = refreshAccessToken(session).finally(() => {
    refreshInFlight = null
  })
  return refreshInFlight
}

/**
 * Bearer + cookies; refresh ~2 min before exp; on 401 retry once after refresh.
 */
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  let session = sessionGetter()

  if (!session?.token) {
    return apiFetch(input, { ...init, credentials: 'include' })
  }

  if (shouldRefreshAccessToken(session.token)) {
    const refreshed = await refreshWithLock(session)
    if (refreshed) {
      session = refreshed
    }
  }

  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${session.token}`)

  let response = await apiFetch(input, {
    ...init,
    headers,
    credentials: 'include',
  })

  if (response.status === 401) {
    const latest = sessionGetter() ?? session
    if (!latest?.token) {
      clearSession()
      sessionSetter(null)
      return response
    }

    const afterRefresh = await refreshWithLock(latest)
    if (!afterRefresh) {
      return response
    }

    const retryHeaders = new Headers(init.headers)
    retryHeaders.set('Authorization', `Bearer ${afterRefresh.token}`)
    response = await apiFetch(input, {
      ...init,
      headers: retryHeaders,
      credentials: 'include',
    })
  }

  return response
}

export async function login(email: string, password: string): Promise<AuthSession> {
  const response = await apiFetch('/api/Auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ email, password }),
  })

  const text = await response.text()

  if (!response.ok) {
    throw new Error(formatAuthFlowError(response.status))
  }

  let data: AuthResponseJson
  try {
    data = JSON.parse(text) as AuthResponseJson
  } catch {
    throw new Error(defaultMessageForHttpStatus(502))
  }

  const session = normalizeAuthResponse(data)
  if (!session) {
    throw new Error(defaultMessageForHttpStatus(502))
  }

  saveSession(session)
  sessionSetter(session)
  return session
}

export async function register(payload: {
  email: string
  username: string
  password: string
  confirmPassword: string
}): Promise<void> {
  const response = await apiFetch('/api/Auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(payload),
  })

  const text = await response.text()

  if (!response.ok) {
    throw new Error(formatAuthFlowError(response.status))
  }
}

const MAX_RESOLVE_USER_IDS = 100

/**
 * Zwraca mapę id → UserName z user API (auth). Review API nie wysyła nazw użytkowników.
 */
export async function resolveUserNames(userIds: string[]): Promise<Record<string, string>> {
  const unique = [
    ...new Set(userIds.map((id) => id.trim()).filter((id) => id.length > 0)),
  ].slice(0, MAX_RESOLVE_USER_IDS)
  if (unique.length === 0) {
    return {}
  }
  const response = await apiFetch('/api/Auth/users/resolve-names', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ userIds: unique }),
  })
  if (!response.ok) {
    return {}
  }
  try {
    const data = (await response.json()) as unknown
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      return data as Record<string, string>
    }
  } catch {
    /* ignore */
  }
  return {}
}

export function authHeaders(session: AuthSession | null): HeadersInit {
  if (!session?.token) return {}
  return { Authorization: `Bearer ${session.token}` }
}
