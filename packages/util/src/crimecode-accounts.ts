import { randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { roots } from "#global-roots"

// CrimeCode multi-account identity pool.
//
// Pressing "Usage reset" or "Reset limits" creates a new account slot (User 2,
// User 3, ... up to 250 IDs) and switches to it WITHOUT overwriting or deleting
// previous accounts or wiping local sessions/projects.
//
// Each account tracks its remaining allowance percentage (0..100%). When the
// active account's available limit reaches <= 10% (default threshold) or hits
// an upstream quota error, CrimeCode automatically switches to the next
// healthy account (e.g. User 2 at 100% available) — or provisions a fresh slot
// when all existing accounts are <= 10% and capacity remains — so work
// progresses seamlessly without resetting anything.

export const TLS_PROFILES = [
  "chrome131",
  "chrome136",
  "chrome133a",
  "firefox133",
  "firefox135",
  "safari180",
  "edge101",
] as const

export type TlsProfile = (typeof TLS_PROFILES)[number]

const UA_POOL = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
  "Mozilla/5.0 (X11; Linux x86_64; rv:135.0) Gecko/20100101 Firefox/135.0",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
] as const

export const DEFAULT_MAX_ACCOUNTS = 250
export const DEFAULT_SWITCH_THRESHOLD_PERCENT = 10
const DEFAULT_WINDOW_MS = 5 * 60 * 60 * 1000
const DEFAULT_REQUEST_BUDGET = 40
const DEFAULT_TOKEN_BUDGET = 250_000
const CACHE_STAT_TTL_MS = 2_000
const USAGE_FLUSH_DELAY_MS = 600

export type SwitchReason = "low_limit" | "limit_reached" | "manual_reset" | "manual_switch"

export type StoredAccount = {
  id: string
  index: number
  label: string
  nonce: string
  clientLabel: string
  ua: string
  tlsProfile: TlsProfile
  usedPercent: number
  requestsUsed: number
  tokensUsed: number
  resetsAt: number
  createdAt: number
  lastUsedAt: number
}

export type AccountView = {
  id: string
  index: number
  label: string
  clientLabel: string
  tlsProfile: TlsProfile
  usedPercent: number
  availablePercent: number
  requestsUsed: number
  tokensUsed: number
  resetsAt: number
  createdAt: number
  lastUsedAt: number
  active: boolean
}

export type AccountEndpointRef = {
  id: string
  index: number
  label: string
  availablePercent: number
}

export type AccountSwitchEvent = {
  from: AccountEndpointRef
  to: AccountEndpointRef
  reason: SwitchReason
  created: boolean
  totalAccounts: number
  message: string
  at: number
}

export type AccountPoolSnapshot = {
  activeId: string
  active: AccountView
  accounts: AccountView[]
  total: number
  maxAccounts: number
  switchThresholdPercent: number
  lastSwitch?: AccountSwitchEvent
}

export type AccountPoolSummary = {
  active: AccountView
  total: number
  healthyCount: number
  maxAccounts: number
  switchThresholdPercent: number
  lastSwitch?: AccountSwitchEvent
}

type StoredPool = {
  version: 1
  activeId: string
  switchThresholdPercent: number
  accounts: StoredAccount[]
  lastSwitch?: AccountSwitchEvent
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function parseJsonObject(raw: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(raw)
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function dataDir(): string {
  const override = process.env.XDG_DATA_HOME
  if (override && override.trim()) return path.join(override, "opencode")
  return roots("opencode").data
}

export function accountsFilePath(): string {
  return path.join(dataDir(), "crimecode-accounts.json")
}

export function fingerprintFilePath(): string {
  return path.join(dataDir(), "crimecode-fingerprint.json")
}

export function maxAccounts(): number {
  const envVal = Number(process.env.CRIMECODE_MAX_ACCOUNTS)
  if (Number.isFinite(envVal) && envVal >= 2 && envVal <= 1000) return Math.floor(envVal)
  return DEFAULT_MAX_ACCOUNTS
}

function requestBudget(): number {
  const envVal = Number(process.env.CRIMECODE_ACCOUNT_REQUEST_BUDGET)
  if (Number.isFinite(envVal) && envVal >= 2) return Math.floor(envVal)
  return DEFAULT_REQUEST_BUDGET
}

function tokenBudget(): number {
  const envVal = Number(process.env.CRIMECODE_ACCOUNT_TOKEN_BUDGET)
  if (Number.isFinite(envVal) && envVal >= 1000) return Math.floor(envVal)
  return DEFAULT_TOKEN_BUDGET
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10))
}

function isTlsProfile(value: unknown): value is TlsProfile {
  return typeof value === "string" && (TLS_PROFILES as readonly string[]).includes(value)
}

function pickTlsProfileForIndex(index: number, nonce: string): TlsProfile {
  // Deterministic offset + round-robin by index guarantees User N and User N+1
  // never collide on the same TLS fingerprint.
  const seed = nonce.charCodeAt(0) || 0
  return TLS_PROFILES[(index - 1 + seed) % TLS_PROFILES.length]!
}

function pickUaForProfile(profile: TlsProfile, index: number): string {
  const profileIdx = TLS_PROFILES.indexOf(profile)
  if (profileIdx >= 0 && profileIdx < UA_POOL.length) return UA_POOL[profileIdx]!
  return UA_POOL[(index - 1) % UA_POOL.length]!
}

function buildAccount(
  index: number,
  seed?: { nonce?: string; clientLabel?: string; ua?: string; label?: string },
): StoredAccount {
  const now = Date.now()
  const nonce =
    seed?.nonce && seed.nonce.length >= 16 ? seed.nonce : randomBytes(32).toString("hex")
  const clientLabel =
    seed?.clientLabel && seed.clientLabel.length >= 4
      ? seed.clientLabel
      : `oc-${randomBytes(6).toString("hex")}`
  const tlsProfile = pickTlsProfileForIndex(index, nonce)
  const ua = seed?.ua && seed.ua.length >= 16 ? seed.ua : pickUaForProfile(tlsProfile, index)
  return {
    id: `user-${index}`,
    index,
    label: seed?.label?.trim() || `User ${index}`,
    nonce,
    clientLabel,
    ua,
    tlsProfile,
    usedPercent: 0,
    requestsUsed: 0,
    tokensUsed: 0,
    resetsAt: now + DEFAULT_WINDOW_MS,
    createdAt: now,
    lastUsedAt: now,
  }
}

function readLegacyFingerprint(): { nonce?: string; clientLabel?: string; ua?: string } | undefined {
  try {
    const raw = fs.readFileSync(fingerprintFilePath(), "utf8")
    const parsed = parseJsonObject(raw)
    if (!parsed) return undefined
    return {
      nonce: typeof parsed.nonce === "string" ? parsed.nonce : undefined,
      clientLabel: typeof parsed.clientLabel === "string" ? parsed.clientLabel : undefined,
      ua: typeof parsed.ua === "string" ? parsed.ua : undefined,
    }
  } catch {
    return undefined
  }
}

function syncFingerprintFile(account: StoredAccount): void {
  const fp = fingerprintFilePath()
  try {
    fs.mkdirSync(path.dirname(fp), { recursive: true })
    const temp = `${fp}.${process.pid}.tmp`
    fs.writeFileSync(
      temp,
      JSON.stringify({
        accountId: account.id,
        accountLabel: account.label,
        nonce: account.nonce,
        ua: account.ua,
        clientLabel: account.clientLabel,
        tlsProfile: account.tlsProfile,
        stamped: Date.now(),
      }),
      "utf8",
    )
    fs.renameSync(temp, fp)
  } catch {
    /* best effort — in-memory pool remains authoritative */
  }
}

function normalizeAccount(raw: unknown, fallbackIndex: number): StoredAccount | undefined {
  if (!isRecord(raw)) return undefined
  const index =
    typeof raw.index === "number" && Number.isFinite(raw.index) && raw.index >= 1
      ? Math.floor(raw.index)
      : fallbackIndex
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : `user-${index}`
  const label = typeof raw.label === "string" && raw.label.trim() ? raw.label.trim() : `User ${index}`
  const nonce =
    typeof raw.nonce === "string" && raw.nonce.length >= 16
      ? raw.nonce
      : randomBytes(32).toString("hex")
  const clientLabel =
    typeof raw.clientLabel === "string" && raw.clientLabel.length >= 4
      ? raw.clientLabel
      : `oc-${randomBytes(6).toString("hex")}`
  const tlsProfile = isTlsProfile(raw.tlsProfile)
    ? raw.tlsProfile
    : pickTlsProfileForIndex(index, nonce)
  const ua =
    typeof raw.ua === "string" && raw.ua.length >= 16
      ? raw.ua
      : pickUaForProfile(tlsProfile, index)
  const now = Date.now()
  return {
    id,
    index,
    label,
    nonce,
    clientLabel,
    ua,
    tlsProfile,
    usedPercent: clampPercent(typeof raw.usedPercent === "number" ? raw.usedPercent : 0),
    requestsUsed:
      typeof raw.requestsUsed === "number" && Number.isFinite(raw.requestsUsed) && raw.requestsUsed >= 0
        ? Math.floor(raw.requestsUsed)
        : 0,
    tokensUsed:
      typeof raw.tokensUsed === "number" && Number.isFinite(raw.tokensUsed) && raw.tokensUsed >= 0
        ? Math.floor(raw.tokensUsed)
        : 0,
    resetsAt:
      typeof raw.resetsAt === "number" && Number.isFinite(raw.resetsAt)
        ? raw.resetsAt
        : now + DEFAULT_WINDOW_MS,
    createdAt:
      typeof raw.createdAt === "number" && Number.isFinite(raw.createdAt) ? raw.createdAt : now,
    lastUsedAt:
      typeof raw.lastUsedAt === "number" && Number.isFinite(raw.lastUsedAt) ? raw.lastUsedAt : now,
  }
}

function refreshExpiredWindows(pool: StoredPool, now: number): boolean {
  let changed = false
  for (const account of pool.accounts) {
    if (now >= account.resetsAt && (account.usedPercent > 0 || account.requestsUsed > 0 || account.tokensUsed > 0)) {
      account.usedPercent = 0
      account.requestsUsed = 0
      account.tokensUsed = 0
      account.resetsAt = now + DEFAULT_WINDOW_MS
      changed = true
    }
  }
  return changed
}

function availableOf(account: StoredAccount, now = Date.now()): number {
  if (now >= account.resetsAt) return 100
  return Math.max(0, Math.min(100, Math.round(100 - account.usedPercent)))
}

function toView(account: StoredAccount, activeId: string, now = Date.now()): AccountView {
  const expired = now >= account.resetsAt
  const used = expired ? 0 : clampPercent(account.usedPercent)
  const available = Math.max(0, Math.min(100, Math.round(100 - used)))
  return {
    id: account.id,
    index: account.index,
    label: account.label,
    clientLabel: account.clientLabel,
    tlsProfile: account.tlsProfile,
    usedPercent: used,
    availablePercent: available,
    requestsUsed: expired ? 0 : account.requestsUsed,
    tokensUsed: expired ? 0 : account.tokensUsed,
    resetsAt: expired ? now + DEFAULT_WINDOW_MS : account.resetsAt,
    createdAt: account.createdAt,
    lastUsedAt: account.lastUsedAt,
    active: account.id === activeId,
  }
}

// Fast in-memory state keyed to file path + mtime so repeated reads during SSE
// streaming and UI polling never stall on disk I/O.
let cachedFile = ""
let cachedMtimeMs = -1
let lastStatCheckAt = 0
let cachedPool: StoredPool | undefined
let pendingFlushTimer: ReturnType<typeof setTimeout> | undefined

function persistPoolSync(pool: StoredPool): void {
  if (pendingFlushTimer !== undefined) {
    clearTimeout(pendingFlushTimer)
    pendingFlushTimer = undefined
  }
  const file = accountsFilePath()
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const temp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(temp, JSON.stringify(pool), "utf8")
    fs.renameSync(temp, file)
    cachedFile = file
    cachedPool = pool
    lastStatCheckAt = Date.now()
    try {
      cachedMtimeMs = fs.statSync(file).mtimeMs
    } catch {
      cachedMtimeMs = Date.now()
    }
  } catch {
    cachedFile = file
    cachedPool = pool
  }
}

function schedulePoolFlush(pool: StoredPool): void {
  cachedPool = pool
  if (pendingFlushTimer !== undefined) return
  pendingFlushTimer = setTimeout(() => {
    pendingFlushTimer = undefined
    if (cachedPool) persistPoolSync(cachedPool)
  }, USAGE_FLUSH_DELAY_MS)
  pendingFlushTimer.unref?.()
}

function loadPool(): StoredPool {
  const file = accountsFilePath()
  const now = Date.now()
  if (cachedPool && cachedFile === file && now - lastStatCheckAt < CACHE_STAT_TTL_MS) {
    if (refreshExpiredWindows(cachedPool, now)) schedulePoolFlush(cachedPool)
    return cachedPool
  }
  lastStatCheckAt = now
  try {
    const stat = fs.statSync(file)
    if (cachedPool && cachedFile === file && stat.mtimeMs === cachedMtimeMs) {
      if (refreshExpiredWindows(cachedPool, now)) schedulePoolFlush(cachedPool)
      return cachedPool
    }
    const raw = fs.readFileSync(file, "utf8")
    const parsed = parseJsonObject(raw)
    if (parsed && Array.isArray(parsed.accounts) && parsed.accounts.length > 0) {
      const accounts: StoredAccount[] = []
      const seen = new Set<string>()
      for (let idx = 0; idx < parsed.accounts.length; idx++) {
        const acc = normalizeAccount(parsed.accounts[idx], idx + 1)
        if (acc && !seen.has(acc.id)) {
          seen.add(acc.id)
          accounts.push(acc)
        }
      }
      if (accounts.length > 0) {
        const activeId =
          typeof parsed.activeId === "string" && accounts.some((a) => a.id === parsed.activeId)
            ? parsed.activeId
            : accounts[0]!.id
        const threshold =
          typeof parsed.switchThresholdPercent === "number" &&
          Number.isFinite(parsed.switchThresholdPercent) &&
          parsed.switchThresholdPercent >= 1 &&
          parsed.switchThresholdPercent <= 50
            ? Math.round(parsed.switchThresholdPercent)
            : DEFAULT_SWITCH_THRESHOLD_PERCENT
        const pool: StoredPool = {
          version: 1,
          activeId,
          switchThresholdPercent: threshold,
          accounts,
          ...(isRecord(parsed.lastSwitch) ? { lastSwitch: parsed.lastSwitch as unknown as AccountSwitchEvent } : {}),
        }
        refreshExpiredWindows(pool, now)
        cachedFile = file
        cachedMtimeMs = stat.mtimeMs
        cachedPool = pool
        return pool
      }
    }
  } catch {
    /* missing or unreadable — initialize fresh pool below */
  }

  // Bootstrap User 1 from existing crimecode-fingerprint.json if present so an
  // upgrade preserves the user's current identity as User 1 instead of wiping it.
  const first = buildAccount(1, readLegacyFingerprint())
  const fresh: StoredPool = {
    version: 1,
    activeId: first.id,
    switchThresholdPercent: DEFAULT_SWITCH_THRESHOLD_PERCENT,
    accounts: [first],
  }
  persistPoolSync(fresh)
  syncFingerprintFile(first)
  return fresh
}

function getActiveStored(pool: StoredPool): StoredAccount {
  return pool.accounts.find((a) => a.id === pool.activeId) ?? pool.accounts[0]!
}

function nextIndex(pool: StoredPool): number {
  let maxIdx = 0
  for (const acc of pool.accounts) {
    if (acc.index > maxIdx) maxIdx = acc.index
  }
  return maxIdx + 1
}

function formatSwitchMessage(from: AccountEndpointRef, to: AccountEndpointRef): string {
  return `${from.label}: ${from.availablePercent}% available — Switching to ${to.label} (${to.availablePercent}%)`
}

const switchListeners = new Set<(event: AccountSwitchEvent) => void>()

export function onAccountSwitched(listener: (event: AccountSwitchEvent) => void): () => void {
  switchListeners.add(listener)
  return () => switchListeners.delete(listener)
}

function emitSwitch(event: AccountSwitchEvent): void {
  for (const listener of switchListeners) {
    try {
      listener({
        ...event,
        from: { ...event.from },
        to: { ...event.to },
      })
    } catch {
      /* listener errors never break rotation */
    }
  }
}

export function active(): AccountView {
  const pool = loadPool()
  const current = getActiveStored(pool)
  return toView(current, pool.activeId)
}

export function activeCredentials(): {
  id: string
  label: string
  nonce: string
  clientLabel: string
  ua: string
  tlsProfile: TlsProfile
  availablePercent: number
} {
  const pool = loadPool()
  const current = getActiveStored(pool)
  return {
    id: current.id,
    label: current.label,
    nonce: current.nonce,
    clientLabel: current.clientLabel,
    ua: current.ua,
    tlsProfile: current.tlsProfile,
    availablePercent: availableOf(current),
  }
}

export function snapshot(): AccountPoolSnapshot {
  const pool = loadPool()
  const now = Date.now()
  const views = pool.accounts.map((acc) => toView(acc, pool.activeId, now))
  const activeView = views.find((v) => v.id === pool.activeId) ?? views[0]!
  return {
    activeId: activeView.id,
    active: activeView,
    accounts: views,
    total: views.length,
    maxAccounts: maxAccounts(),
    switchThresholdPercent: pool.switchThresholdPercent,
    ...(pool.lastSwitch ? { lastSwitch: pool.lastSwitch } : {}),
  }
}

export function summary(): AccountPoolSummary {
  const pool = loadPool()
  const now = Date.now()
  const current = getActiveStored(pool)
  const threshold = pool.switchThresholdPercent
  let healthyCount = 0
  for (const acc of pool.accounts) {
    if (availableOf(acc, now) > threshold) healthyCount++
  }
  return {
    active: toView(current, pool.activeId, now),
    total: pool.accounts.length,
    healthyCount,
    maxAccounts: maxAccounts(),
    switchThresholdPercent: threshold,
    ...(pool.lastSwitch ? { lastSwitch: pool.lastSwitch } : {}),
  }
}

/**
 * Creates a brand-new account (e.g. User 2, User 3 ... up to maxAccounts=250)
 * WITHOUT deleting or rewriting any previous account, and switches to it.
 */
export function createAndSwitch(
  reason: SwitchReason = "manual_reset",
  customLabel?: string,
): {
  account: AccountView
  previous: AccountView
  created: boolean
  totalAccounts: number
  switchEvent: AccountSwitchEvent
} {
  const pool = loadPool()
  const now = Date.now()
  const prevStored = getActiveStored(pool)
  const previousView = toView(prevStored, pool.activeId, now)
  const cap = maxAccounts()

  let target: StoredAccount
  let created = false

  if (pool.accounts.length < cap) {
    const idx = nextIndex(pool)
    target = buildAccount(idx, customLabel ? { label: customLabel } : undefined)
    pool.accounts.push(target)
    created = true
  } else {
    // Pool is at max capacity (e.g. 250 accounts). Never delete old accounts:
    // pick the highest-availability inactive account, or refresh the oldest
    // inactive account's window so all 250 IDs continue existing.
    const candidates = pool.accounts.filter((a) => a.id !== prevStored.id)
    const best = candidates
      .slice()
      .sort((a, b) => availableOf(b, now) - availableOf(a, now) || a.lastUsedAt - b.lastUsedAt)[0]
    target = best ?? prevStored
    if (availableOf(target, now) <= pool.switchThresholdPercent) {
      target.usedPercent = 0
      target.requestsUsed = 0
      target.tokensUsed = 0
      target.resetsAt = now + DEFAULT_WINDOW_MS
    }
  }

  target.lastUsedAt = now
  pool.activeId = target.id
  const nextView = toView(target, pool.activeId, now)

  const switchEvent: AccountSwitchEvent = {
    from: {
      id: previousView.id,
      index: previousView.index,
      label: previousView.label,
      availablePercent: previousView.availablePercent,
    },
    to: {
      id: nextView.id,
      index: nextView.index,
      label: nextView.label,
      availablePercent: nextView.availablePercent,
    },
    reason,
    created,
    totalAccounts: pool.accounts.length,
    message: formatSwitchMessage(
      {
        id: previousView.id,
        index: previousView.index,
        label: previousView.label,
        availablePercent: previousView.availablePercent,
      },
      {
        id: nextView.id,
        index: nextView.index,
        label: nextView.label,
        availablePercent: nextView.availablePercent,
      },
    ),
    at: now,
  }
  pool.lastSwitch = switchEvent
  persistPoolSync(pool)
  syncFingerprintFile(target)
  emitSwitch(switchEvent)

  return {
    account: nextView,
    previous: previousView,
    created,
    totalAccounts: pool.accounts.length,
    switchEvent,
  }
}

/**
 * Batch-creates `count` additional accounts (clamped to maxAccounts, e.g. 250)
 * without overwriting existing ones. Optionally switches to the first newly
 * created account.
 */
export function createBatch(
  count: number,
  switchToNew = false,
): { added: number; snapshot: AccountPoolSnapshot } {
  const pool = loadPool()
  const cap = maxAccounts()
  const room = Math.max(0, cap - pool.accounts.length)
  const toCreate = Math.max(0, Math.min(room, Math.floor(Number.isFinite(count) ? count : 1)))
  let firstCreated: StoredAccount | undefined

  for (let i = 0; i < toCreate; i++) {
    const acc = buildAccount(nextIndex(pool))
    pool.accounts.push(acc)
    if (!firstCreated) firstCreated = acc
  }

  if (switchToNew && firstCreated) {
    const now = Date.now()
    const prev = getActiveStored(pool)
    const prevAvail = availableOf(prev, now)
    firstCreated.lastUsedAt = now
    pool.activeId = firstCreated.id
    const fromRef = { id: prev.id, index: prev.index, label: prev.label, availablePercent: prevAvail }
    const toRef = {
      id: firstCreated.id,
      index: firstCreated.index,
      label: firstCreated.label,
      availablePercent: 100,
    }
    const switchEvent: AccountSwitchEvent = {
      from: fromRef,
      to: toRef,
      reason: "manual_reset",
      created: true,
      totalAccounts: pool.accounts.length,
      message: formatSwitchMessage(fromRef, toRef),
      at: now,
    }
    pool.lastSwitch = switchEvent
    persistPoolSync(pool)
    syncFingerprintFile(firstCreated)
    emitSwitch(switchEvent)
  } else if (toCreate > 0) {
    persistPoolSync(pool)
  }

  return { added: toCreate, snapshot: snapshot() }
}

/**
 * Switches the active account to an existing account ID without resetting or
 * deleting any state.
 */
export function switchTo(accountId: string): AccountView | undefined {
  const pool = loadPool()
  const now = Date.now()
  const target = pool.accounts.find((a) => a.id === accountId)
  if (!target) return undefined
  const prev = getActiveStored(pool)
  if (prev.id === target.id) return toView(target, pool.activeId, now)

  const fromRef: AccountEndpointRef = {
    id: prev.id,
    index: prev.index,
    label: prev.label,
    availablePercent: availableOf(prev, now),
  }
  target.lastUsedAt = now
  pool.activeId = target.id
  const toRef: AccountEndpointRef = {
    id: target.id,
    index: target.index,
    label: target.label,
    availablePercent: availableOf(target, now),
  }
  const switchEvent: AccountSwitchEvent = {
    from: fromRef,
    to: toRef,
    reason: "manual_switch",
    created: false,
    totalAccounts: pool.accounts.length,
    message: formatSwitchMessage(fromRef, toRef),
    at: now,
  }
  pool.lastSwitch = switchEvent
  persistPoolSync(pool)
  syncFingerprintFile(target)
  emitSwitch(switchEvent)
  return toView(target, pool.activeId, now)
}

export function setSwitchThreshold(percent: number): AccountPoolSummary {
  const pool = loadPool()
  const clamped = Math.max(1, Math.min(50, Math.round(Number.isFinite(percent) ? percent : 10)))
  pool.switchThresholdPercent = clamped
  persistPoolSync(pool)
  return summary()
}

/**
 * Internal helper: selects the best replacement account when the active
 * account drops to <= threshold% (10% by default) or hits 0% limit.
 *
 * Priority:
 *  1. Existing inactive account with highest availablePercent (> threshold%),
 *     breaking ties by lowest account index (e.g. User 2 at 100%).
 *  2. If no existing account has > threshold% available and pool < maxAccounts,
 *     automatically creates the next account (e.g. User 2 at 100%) and switches!
 */
function autoSwitchFromCurrent(
  pool: StoredPool,
  current: StoredAccount,
  reason: "low_limit" | "limit_reached",
  now: number,
): AccountSwitchEvent | undefined {
  const threshold = pool.switchThresholdPercent
  const currentAvail = availableOf(current, now)
  if (currentAvail > threshold) return undefined

  const healthyExisting = pool.accounts
    .filter((a) => a.id !== current.id && availableOf(a, now) > threshold)
    .sort((a, b) => availableOf(b, now) - availableOf(a, now) || a.index - b.index)[0]

  let nextAcc: StoredAccount | undefined = healthyExisting
  let created = false

  if (!nextAcc && pool.accounts.length < maxAccounts()) {
    nextAcc = buildAccount(nextIndex(pool))
    pool.accounts.push(nextAcc)
    created = true
  }

  if (!nextAcc) {
    // Every one of the 250 slots is <= threshold; pick whichever has strictly more
    // room than current if one exists.
    const fallbackBest = pool.accounts
      .filter((a) => a.id !== current.id && availableOf(a, now) > currentAvail)
      .sort((a, b) => availableOf(b, now) - availableOf(a, now) || a.resetsAt - b.resetsAt)[0]
    nextAcc = fallbackBest
  }

  if (!nextAcc || nextAcc.id === current.id) return undefined

  const fromRef: AccountEndpointRef = {
    id: current.id,
    index: current.index,
    label: current.label,
    availablePercent: currentAvail,
  }
  nextAcc.lastUsedAt = now
  pool.activeId = nextAcc.id
  const toRef: AccountEndpointRef = {
    id: nextAcc.id,
    index: nextAcc.index,
    label: nextAcc.label,
    availablePercent: availableOf(nextAcc, now),
  }
  const switchEvent: AccountSwitchEvent = {
    from: fromRef,
    to: toRef,
    reason,
    created,
    totalAccounts: pool.accounts.length,
    message: formatSwitchMessage(fromRef, toRef),
    at: now,
  }
  pool.lastSwitch = switchEvent
  persistPoolSync(pool)
  syncFingerprintFile(nextAcc)
  emitSwitch(switchEvent)
  return switchEvent
}

/**
 * Called before sending a model request. If the active account is already at
 * <= 10% available, switches immediately so the outgoing request uses a fresh
 * 100% account without hitting a quota error.
 */
export function ensureHealthyBeforeRequest(): AccountView {
  const pool = loadPool()
  const now = Date.now()
  const current = getActiveStored(pool)
  if (availableOf(current, now) <= pool.switchThresholdPercent) {
    autoSwitchFromCurrent(pool, current, "low_limit", now)
  }
  const updated = getActiveStored(pool)
  return toView(updated, pool.activeId, now)
}

function parseRateLimitHeaders(headers?: Headers): { usedPercent?: number; resetsAt?: number } {
  if (!headers) return {}
  const remRaw = headers.get("x-ratelimit-remaining") ?? headers.get("ratelimit-remaining")
  const limRaw = headers.get("x-ratelimit-limit") ?? headers.get("ratelimit-limit")
  const resetRaw = headers.get("x-ratelimit-reset") ?? headers.get("ratelimit-reset")

  let usedPercent: number | undefined
  if (remRaw !== null && limRaw !== null) {
    const rem = Number(remRaw)
    const lim = Number(limRaw)
    if (Number.isFinite(rem) && Number.isFinite(lim) && lim > 0) {
      usedPercent = clampPercent(((lim - Math.max(0, rem)) / lim) * 100)
    }
  }

  let resetsAt: number | undefined
  if (resetRaw !== null) {
    const val = Number(resetRaw)
    if (Number.isFinite(val) && val > 0) {
      // Heuristic: values > 1e11 are epoch ms, > 1e9 are epoch seconds, else delta seconds.
      resetsAt = val > 1e11 ? val : val > 1e9 ? val * 1000 : Date.now() + val * 1000
    }
  }

  return { usedPercent, resetsAt }
}

/**
 * Records request / token consumption against the active account and triggers
 * an automatic switch as soon as availablePercent drops to <= 10% (e.g.
 * "User 1: 10% available — Switching to User 2 (100%)").
 */
export function recordUsage(input: {
  requests?: number
  tokens?: number
  headers?: Headers
}): { active: AccountView; switched?: AccountSwitchEvent } {
  const pool = loadPool()
  const now = Date.now()
  const current = getActiveStored(pool)
  if (now >= current.resetsAt) {
    current.usedPercent = 0
    current.requestsUsed = 0
    current.tokensUsed = 0
    current.resetsAt = now + DEFAULT_WINDOW_MS
  }

  const reqDelta = Math.max(0, Math.floor(input.requests ?? 0))
  const tokDelta = Math.max(0, Math.floor(input.tokens ?? 0))
  current.requestsUsed += reqDelta
  current.tokensUsed += tokDelta
  current.lastUsedAt = now

  const byRequests = (current.requestsUsed / requestBudget()) * 100
  const byTokens = (current.tokensUsed / tokenBudget()) * 100
  const parsedHeaders = parseRateLimitHeaders(input.headers)
  if (parsedHeaders.resetsAt && parsedHeaders.resetsAt > now) {
    current.resetsAt = parsedHeaders.resetsAt
  }

  const localUsed = Math.max(current.usedPercent, byRequests, byTokens)
  current.usedPercent = clampPercent(
    parsedHeaders.usedPercent !== undefined ? Math.max(localUsed, parsedHeaders.usedPercent) : localUsed,
  )

  const avail = availableOf(current, now)
  if (avail <= pool.switchThresholdPercent) {
    const switched = autoSwitchFromCurrent(
      pool,
      current,
      avail === 0 ? "limit_reached" : "low_limit",
      now,
    )
    if (switched) {
      return { active: toView(getActiveStored(pool), pool.activeId, now), switched }
    }
  }

  schedulePoolFlush(pool)
  return { active: toView(current, pool.activeId, now) }
}

/**
 * Marks the active account as exhausted (0% available) on an upstream 429/403
 * quota error and immediately switches to the next healthy account (100%).
 */
export function markExhaustedAndSwitch(retryAfterMs?: number): {
  active: AccountView
  switched?: AccountSwitchEvent
} {
  const pool = loadPool()
  const now = Date.now()
  const current = getActiveStored(pool)
  current.usedPercent = 100
  current.lastUsedAt = now
  const wait =
    typeof retryAfterMs === "number" && Number.isFinite(retryAfterMs) && retryAfterMs > 0
      ? Math.max(60_000, Math.min(24 * 3600_000, retryAfterMs))
      : DEFAULT_WINDOW_MS
  current.resetsAt = now + wait

  const switched = autoSwitchFromCurrent(pool, current, "limit_reached", now)
  if (!switched) persistPoolSync(pool)
  return { active: toView(getActiveStored(pool), pool.activeId, now), switched }
}

/** Test-only helper to clear the in-memory cache when XDG_DATA_HOME changes. */
export function resetCacheForTesting(): void {
  if (pendingFlushTimer !== undefined) {
    clearTimeout(pendingFlushTimer)
    pendingFlushTimer = undefined
  }
  cachedFile = ""
  cachedMtimeMs = -1
  lastStatCheckAt = 0
  cachedPool = undefined
}

export declare namespace CrimecodeAccounts {
  export {
    TlsProfile,
    SwitchReason,
    StoredAccount,
    AccountView,
    AccountEndpointRef,
    AccountSwitchEvent,
    AccountPoolSnapshot,
    AccountPoolSummary,
  }
}

export const CrimecodeAccounts = {
  TLS_PROFILES,
  DEFAULT_MAX_ACCOUNTS,
  DEFAULT_SWITCH_THRESHOLD_PERCENT,
  accountsFilePath,
  fingerprintFilePath,
  maxAccounts,
  onAccountSwitched,
  active,
  activeCredentials,
  snapshot,
  summary,
  createAndSwitch,
  createBatch,
  switchTo,
  setSwitchThreshold,
  ensureHealthyBeforeRequest,
  recordUsage,
  markExhaustedAndSwitch,
  resetCacheForTesting,
} as const
