import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { dirname, join } from "node:path"
import { roots } from "#global-roots"

// CrimeCode Discord Server + Role Gate.
// Implements the 2-step Discord OAuth2 verification without requiring a bot:
//   1. Exchanges authorization code using `identify guilds.members.read`
//   2. CHECK 1: GET /users/@me/guilds/{guildId}/member (404 -> not_in_server)
//   3. CHECK 2: member.roles.includes(requiredRoleId) (false -> missing_role)
//   4. Persists an HMAC-signed 7-day session in <XDG_DATA_HOME>/opencode/crimecode-discord-auth.json
//   5. Spins up an ephemeral listener on DISCORD_REDIRECT_URI (http://localhost:3000/auth/callback)
//      only while login is in flight, freeing port 3000 immediately afterward.

const DISCORD_API = "https://discord.com/api/v10"
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000 // 7 days
const LOGIN_FLOW_TIMEOUT_MS = 5 * 60 * 1000 // 5 minutes

const DEFAULT_CLIENT_ID = "1576194392845197553"
const DEFAULT_CLIENT_SECRET = "gaJx_bpmAsfLVJ50EPbqthtwvbiMbuM1"
const DEFAULT_REDIRECT_URI = "http://localhost:3000/auth/callback"
const DEFAULT_GUILD_ID = "1566856690756882442"
const DEFAULT_REQUIRED_ROLE_ID = "1568256979829264404"

export type DiscordAuthErrorCode = "unauthenticated" | "not_in_server" | "missing_role" | "discord_error"

export interface DiscordUserInfo {
  readonly id: string
  readonly username: string
  readonly globalName?: string
  readonly avatarUrl?: string
}

export interface DiscordAuthStatus {
  readonly ok: true
  readonly enabled: boolean
  readonly authenticated: boolean
  readonly authorized: boolean
  readonly pending: boolean
  readonly error?: DiscordAuthErrorCode
  readonly message?: string
  readonly user?: DiscordUserInfo
  readonly guildId: string
  readonly requiredRoleId: string
  readonly guildName?: string
  readonly inviteUrl?: string
  readonly verifiedAt?: number
  readonly expiresAt?: number
  readonly lastAttemptAt?: number
  readonly loginUrl: string
}

interface StoredSession {
  readonly version: 1
  readonly user: DiscordUserInfo
  readonly guildId: string
  readonly roleId: string
  readonly roles: ReadonlyArray<string>
  readonly verifiedAt: number
  readonly expiresAt: number
  readonly sig: string
}

interface DiscordConfig {
  readonly enabled: boolean
  readonly clientId: string
  readonly clientSecret: string
  readonly redirectUri: string
  readonly guildId: string
  readonly requiredRoleId: string
  readonly inviteUrl?: string
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function resolveConfig(): DiscordConfig {
  const disabled = process.env.CRIMECODE_DISABLE_DISCORD_AUTH === "1"
  const invite = (process.env.DISCORD_INVITE_URL ?? "").trim()
  return {
    enabled: !disabled,
    clientId: (process.env.DISCORD_CLIENT_ID ?? DEFAULT_CLIENT_ID).trim(),
    clientSecret: (process.env.DISCORD_CLIENT_SECRET ?? DEFAULT_CLIENT_SECRET).trim(),
    redirectUri: (process.env.DISCORD_REDIRECT_URI ?? DEFAULT_REDIRECT_URI).trim(),
    guildId: (process.env.DISCORD_GUILD_ID ?? DEFAULT_GUILD_ID).trim(),
    requiredRoleId: (process.env.DISCORD_REQUIRED_ROLE_ID ?? DEFAULT_REQUIRED_ROLE_ID).trim(),
    ...(invite ? { inviteUrl: invite } : {}),
  }
}

export function authFilePath(): string {
  const xdg = process.env.XDG_DATA_HOME
  if (xdg && xdg.trim()) return join(xdg, "opencode", "crimecode-discord-auth.json")
  return join(roots("opencode").data, "crimecode-discord-auth.json")
}

function signPayload(user: DiscordUserInfo, guildId: string, roleId: string, verifiedAt: number, expiresAt: number): string {
  const cfg = resolveConfig()
  const key = `crimecode-discord-v1:${cfg.clientSecret}:${cfg.guildId}:${cfg.requiredRoleId}`
  const data = `${user.id}|${user.username}|${guildId}|${roleId}|${verifiedAt}|${expiresAt}`
  return createHmac("sha256", key).update(data).digest("hex")
}

function verifySignature(session: StoredSession): boolean {
  const expected = signPayload(
    session.user,
    session.guildId,
    session.roleId,
    session.verifiedAt,
    session.expiresAt,
  )
  const a = Buffer.from(expected, "utf8")
  const b = Buffer.from(session.sig, "utf8")
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

let cachedSession: StoredSession | null | undefined
let cachedMtimeMs = -1
let cachedCheckedAt = 0
let lastAttemptAt = 0

let lastAttemptError: {
  error: DiscordAuthErrorCode
  message: string
  user?: DiscordUserInfo
  authenticated: boolean
} | null = null

let activeCallbackServer: Server | null = null
let activeFlowTimer: ReturnType<typeof setTimeout> | null = null
let activeOauthState = ""

let cachedWidgetInfo: { guildName?: string; inviteUrl?: string; fetchedAt: number } | null = null

type AuthListener = (status: DiscordAuthStatus) => void
const listeners = new Set<AuthListener>()

export function onAuthChanged(listener: AuthListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function notifyListeners(): void {
  const current = status()
  for (const fn of listeners) {
    try {
      fn(current)
    } catch {
      /* ignore listener errors */
    }
  }
}

function readStoredSession(): StoredSession | null {
  const now = Date.now()
  const file = authFilePath()

  // Cache only non-null verified sessions briefly (400ms) so cross-process CLI logins
  // are picked up on the very next check and CLI logouts lock running servers within <400ms.
  if (cachedSession && now - cachedCheckedAt < 400) {
    if (now > cachedSession.expiresAt) {
      logout()
      return null
    }
    return cachedSession
  }
  cachedCheckedAt = now

  try {
    if (!existsSync(file)) {
      cachedSession = null
      cachedMtimeMs = -1
      return null
    }
    const st = statSync(file)
    if (cachedSession !== undefined && st.mtimeMs === cachedMtimeMs) {
      if (cachedSession && now > cachedSession.expiresAt) {
        logout()
        return null
      }
      return cachedSession
    }

    const raw: unknown = JSON.parse(readFileSync(file, "utf8"))
    if (!isPlainObject(raw) || raw.version !== 1 || !isPlainObject(raw.user)) {
      cachedSession = null
      return null
    }
    const id = typeof raw.user.id === "string" ? raw.user.id : ""
    const username = typeof raw.user.username === "string" ? raw.user.username : ""
    const globalName = typeof raw.user.globalName === "string" ? raw.user.globalName : undefined
    const avatarUrl = typeof raw.user.avatarUrl === "string" ? raw.user.avatarUrl : undefined
    const guildId = typeof raw.guildId === "string" ? raw.guildId : ""
    const roleId = typeof raw.roleId === "string" ? raw.roleId : ""
    const verifiedAt = typeof raw.verifiedAt === "number" ? raw.verifiedAt : 0
    const expiresAt = typeof raw.expiresAt === "number" ? raw.expiresAt : 0
    const sig = typeof raw.sig === "string" ? raw.sig : ""
    const roles = Array.isArray(raw.roles) ? raw.roles.filter((r): r is string => typeof r === "string") : []

    if (!id || !username || !guildId || !roleId || !sig || now > expiresAt) {
      cachedSession = null
      return null
    }

    const cfg = resolveConfig()
    if (guildId !== cfg.guildId || roleId !== cfg.requiredRoleId || !roles.includes(cfg.requiredRoleId)) {
      cachedSession = null
      return null
    }

    const session: StoredSession = {
      version: 1,
      user: {
        id,
        username,
        ...(globalName ? { globalName } : {}),
        ...(avatarUrl ? { avatarUrl } : {}),
      },
      guildId,
      roleId,
      roles,
      verifiedAt,
      expiresAt,
      sig,
    }

    if (!verifySignature(session)) {
      cachedSession = null
      return null
    }

    cachedSession = session
    cachedMtimeMs = st.mtimeMs
    return session
  } catch {
    cachedSession = null
    return null
  }
}

function saveVerifiedSession(user: DiscordUserInfo, roles: ReadonlyArray<string>): StoredSession {
  const cfg = resolveConfig()
  const verifiedAt = Date.now()
  const expiresAt = verifiedAt + SESSION_TTL_MS
  const sig = signPayload(user, cfg.guildId, cfg.requiredRoleId, verifiedAt, expiresAt)
  const session: StoredSession = {
    version: 1,
    user,
    guildId: cfg.guildId,
    roleId: cfg.requiredRoleId,
    roles,
    verifiedAt,
    expiresAt,
    sig,
  }

  const file = authFilePath()
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify(session, null, 2), "utf8")
  cachedSession = session
  cachedCheckedAt = Date.now()
  try {
    cachedMtimeMs = statSync(file).mtimeMs
  } catch {
    cachedMtimeMs = Date.now()
  }
  lastAttemptError = null
  return session
}

export function buildLoginUrl(state?: string): string {
  const cfg = resolveConfig()
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: "code",
    scope: "identify guilds.members.read",
    guild_id: cfg.guildId,
    prompt: "consent",
  })
  if (state) params.set("state", state)
  return `${DISCORD_API}/oauth2/authorize?${params.toString()}`
}

async function refreshGuildWidgetMetadata(): Promise<void> {
  const now = Date.now()
  if (cachedWidgetInfo && now - cachedWidgetInfo.fetchedAt < 10 * 60 * 1000) return
  const cfg = resolveConfig()
  try {
    const res = await fetch(`${DISCORD_API}/guilds/${cfg.guildId}/widget.json`)
    if (!res.ok) {
      cachedWidgetInfo = { fetchedAt: now }
      return
    }
    const raw: unknown = await res.json()
    if (isPlainObject(raw)) {
      cachedWidgetInfo = {
        guildName: typeof raw.name === "string" ? raw.name : undefined,
        inviteUrl: typeof raw.instant_invite === "string" ? raw.instant_invite : undefined,
        fetchedAt: now,
      }
      notifyListeners()
    }
  } catch {
    cachedWidgetInfo = { fetchedAt: now }
  }
}

async function exchangeCodeForToken(code: string): Promise<string> {
  const cfg = resolveConfig()
  const body = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    grant_type: "authorization_code",
    code,
    redirect_uri: cfg.redirectUri,
  })

  const res = await fetch(`${DISCORD_API}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  })

  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`Discord token exchange failed (${res.status}): ${text.slice(0, 180)}`)
  }

  const raw: unknown = await res.json()
  if (!isPlainObject(raw) || typeof raw.access_token !== "string") {
    throw new Error("Discord did not return an access_token")
  }
  return raw.access_token
}

async function fetchDiscordUser(accessToken: string): Promise<DiscordUserInfo> {
  const res = await fetch(`${DISCORD_API}/users/@me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!res.ok) {
    throw new Error(`Failed to fetch Discord profile (${res.status})`)
  }
  const raw: unknown = await res.json()
  if (!isPlainObject(raw) || typeof raw.id !== "string" || typeof raw.username !== "string") {
    throw new Error("Invalid Discord user profile response")
  }
  const globalName = typeof raw.global_name === "string" && raw.global_name ? raw.global_name : undefined
  const avatarHash = typeof raw.avatar === "string" && raw.avatar ? raw.avatar : undefined
  const avatarUrl = avatarHash ? `https://cdn.discordapp.com/avatars/${raw.id}/${avatarHash}.png?size=128` : undefined
  return {
    id: raw.id,
    username: raw.username,
    ...(globalName ? { globalName } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
  }
}

async function checkGuildMembership(
  accessToken: string,
  guildId: string,
): Promise<{ inServer: boolean; roles: ReadonlyArray<string> }> {
  const res = await fetch(`${DISCORD_API}/users/@me/guilds/${guildId}/member`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (res.status === 404) {
    return { inServer: false, roles: [] }
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "")
    throw new Error(`Guild membership check failed (${res.status}): ${text.slice(0, 180)}`)
  }
  const raw: unknown = await res.json()
  const roles =
    isPlainObject(raw) && Array.isArray(raw.roles)
      ? raw.roles.filter((r): r is string => typeof r === "string")
      : []
  return { inServer: true, roles }
}

export async function handleOAuthCallback(code: string, stateParam?: string | null): Promise<{
  statusCode: number
  html: string
  status: DiscordAuthStatus
}> {
  const cfg = resolveConfig()

  if (activeOauthState && stateParam && stateParam !== activeOauthState) {
    lastAttemptAt = Date.now()
    lastAttemptError = {
      error: "discord_error",
      message: "OAuth state mismatch. Please click Verify with Discord again.",
      authenticated: false,
    }
    notifyListeners()
    return {
      statusCode: 400,
      html: renderCallbackHtml("Verification State Expired", lastAttemptError.message, "error"),
      status: status(),
    }
  }

  try {
    const accessToken = await exchangeCodeForToken(code)
    const user = await fetchDiscordUser(accessToken)

    // CHECK 1 — is the user in the specified Discord server?
    const membership = await checkGuildMembership(accessToken, cfg.guildId)
    if (!membership.inServer) {
      lastAttemptAt = Date.now()
      lastAttemptError = {
        error: "not_in_server",
        message: "You must join the official CrimeCode Discord server before unlocking the IDE.",
        user,
        authenticated: true,
      }
      scheduleCloseCallbackServer(1500)
      notifyListeners()
      const invite = cfg.inviteUrl ?? cachedWidgetInfo?.inviteUrl
      return {
        statusCode: 403,
        html: renderCallbackHtml(
          "Discord Server Required",
          `Signed in as @${user.username}, but your account is not in the required Discord server yet. Join the server and click Verify Again inside CrimeCode.`,
          "denied",
          invite,
        ),
        status: status(),
      }
    }

    // CHECK 2 — does the user have the required role in that server?
    if (!membership.roles.includes(cfg.requiredRoleId)) {
      lastAttemptAt = Date.now()
      lastAttemptError = {
        error: "missing_role",
        message: `Signed in as @${user.username}, but you do not have the required server role yet.`,
        user,
        authenticated: true,
      }
      scheduleCloseCallbackServer(1500)
      notifyListeners()
      return {
        statusCode: 403,
        html: renderCallbackHtml(
          "Required Role Missing",
          `Signed in as @${user.username} — you are in the server, but you don't have the required access role yet. Obtain the role in Discord, then click Verify Again in CrimeCode.`,
          "denied",
        ),
        status: status(),
      }
    }

    // Both checks passed -> persist verified session
    lastAttemptAt = Date.now()
    saveVerifiedSession(user, membership.roles)
    scheduleCloseCallbackServer(1200)
    notifyListeners()
    return {
      statusCode: 200,
      html: renderCallbackHtml(
        "CrimeCode Unlocked",
        `Welcome @${user.username}! Server membership and role verified. You can close this tab and return to CrimeCode.`,
        "ok",
      ),
      status: status(),
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    lastAttemptAt = Date.now()
    lastAttemptError = {
      error: "discord_error",
      message: msg,
      authenticated: false,
    }
    scheduleCloseCallbackServer(1500)
    notifyListeners()
    return {
      statusCode: 502,
      html: renderCallbackHtml("Discord Verification Error", msg, "error"),
      status: status(),
    }
  }
}

function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

function renderCallbackHtml(
  title: string,
  body: string,
  tone: "ok" | "denied" | "error",
  inviteUrl?: string,
): string {
  const accent = tone === "ok" ? "#10B981" : "#E11D48"
  const badge = tone === "ok" ? "ACCESS GRANTED" : tone === "denied" ? "ACCESS RESTRICTED" : "AUTH ERROR"
  const autoClose =
    tone === "ok"
      ? `<script>setTimeout(() => { try { window.close(); } catch {} }, 1800);</script>`
      : ""
  const inviteBtn = inviteUrl
    ? `<a href="${escapeHtml(inviteUrl)}" style="display:inline-block;margin-top:18px;padding:10px 20px;background:#F2F2F5;color:#09090B;text-decoration:none;border-radius:8px;font-weight:600;font-size:13px;">Join Discord Server →</a>`
    : ""

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>${escapeHtml(title)} — CrimeCode</title>
</head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#08080A;color:#F4F4F6;font-family:'Segoe UI Variable Display','Segoe UI',system-ui,sans-serif;">
  <div style="max-width:440px;margin:24px;padding:32px;background:#111116;border:1px solid #22222C;border-radius:16px;box-shadow:0 24px 64px rgba(0,0,0,0.75);">
    <div style="display:inline-flex;align-items:center;gap:8px;padding:4px 10px;border-radius:999px;background:#181820;border:1px solid #2A2A36;font-size:10px;font-weight:700;letter-spacing:0.08em;color:${accent};">
      <span style="width:7px;height:7px;border-radius:50%;background:${accent};"></span>
      ${badge}
    </div>
    <h1 style="margin:16px 0 10px;font-size:22px;font-weight:700;letter-spacing:-0.02em;">${escapeHtml(title)}</h1>
    <p style="margin:0;color:#A1A1AC;font-size:13.5px;line-height:1.6;">${escapeHtml(body)}</p>
    ${inviteBtn}
  </div>
  ${autoClose}
</body>
</html>`
}

function closeCallbackServerNow(): void {
  if (activeFlowTimer) {
    clearTimeout(activeFlowTimer)
    activeFlowTimer = null
  }
  if (activeCallbackServer) {
    const srv = activeCallbackServer
    activeCallbackServer = null
    try {
      srv.close()
    } catch {
      /* ignore */
    }
    notifyListeners()
  }
}

function scheduleCloseCallbackServer(delayMs: number): void {
  if (activeFlowTimer) clearTimeout(activeFlowTimer)
  activeFlowTimer = setTimeout(() => {
    closeCallbackServerNow()
  }, delayMs)
}

async function ensureEphemeralCallbackServer(): Promise<void> {
  if (activeCallbackServer) {
    scheduleCloseCallbackServer(LOGIN_FLOW_TIMEOUT_MS)
    return
  }

  const cfg = resolveConfig()
  const parsed = new URL(cfg.redirectUri)
  const port = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80))
  const callbackPath = parsed.pathname || "/auth/callback"

  const srv = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const reqUrl = new URL(req.url ?? "/", `http://localhost:${port}`)
      if (reqUrl.pathname === "/auth/login") {
        res.statusCode = 302
        res.setHeader("Location", buildLoginUrl(activeOauthState))
        res.end()
        return
      }

      if (reqUrl.pathname === callbackPath || reqUrl.pathname === "/auth/callback") {
        const errParam = reqUrl.searchParams.get("error")
        if (errParam) {
          lastAttemptAt = Date.now()
          lastAttemptError = {
            error: "discord_error",
            message: reqUrl.searchParams.get("error_description") ?? `Discord authorization cancelled (${errParam}).`,
            authenticated: false,
          }
          scheduleCloseCallbackServer(1200)
          notifyListeners()
          res.statusCode = 400
          res.setHeader("Content-Type", "text/html; charset=utf-8")
          res.end(renderCallbackHtml("Authorization Cancelled", lastAttemptError.message, "error"))
          return
        }

        const code = reqUrl.searchParams.get("code")
        if (!code) {
          res.statusCode = 400
          res.setHeader("Content-Type", "application/json; charset=utf-8")
          res.end(JSON.stringify({ error: "no_code", message: "Discord did not send an auth code." }))
          return
        }

        const outcome = await handleOAuthCallback(code, reqUrl.searchParams.get("state"))
        res.statusCode = outcome.statusCode
        res.setHeader("Content-Type", "text/html; charset=utf-8")
        res.end(outcome.html)
        return
      }

      if (reqUrl.pathname === "/auth/logout") {
        logout()
        res.statusCode = 200
        res.setHeader("Content-Type", "application/json; charset=utf-8")
        res.end(JSON.stringify({ ok: true, message: "Logged out." }))
        return
      }

      res.statusCode = 404
      res.setHeader("Content-Type", "application/json; charset=utf-8")
      res.end(JSON.stringify({ error: "not_found", login: "/auth/login" }))
    } catch (err) {
      res.statusCode = 500
      res.setHeader("Content-Type", "text/plain; charset=utf-8")
      res.end(err instanceof Error ? err.message : "Internal callback error")
    }
  })

  await new Promise<void>((resolve, reject) => {
    srv.once("error", reject)
    // Listen on default dual-stack / all local interfaces so both IPv4 127.0.0.1 and IPv6 ::1 `localhost:3000` resolve
    srv.listen(port, () => {
      srv.off("error", reject)
      resolve()
    })
  })

  activeCallbackServer = srv
  scheduleCloseCallbackServer(LOGIN_FLOW_TIMEOUT_MS)
}

export async function startLoginFlow(): Promise<{ loginUrl: string; status: DiscordAuthStatus }> {
  void refreshGuildWidgetMetadata()
  activeOauthState = randomBytes(16).toString("hex")
  lastAttemptError = null
  await ensureEphemeralCallbackServer()
  const url = buildLoginUrl(activeOauthState)
  notifyListeners()
  return {
    loginUrl: url,
    status: status(),
  }
}

export function isAuthorized(): boolean {
  const cfg = resolveConfig()
  if (!cfg.enabled) return true
  return readStoredSession() !== null
}

export function status(): DiscordAuthStatus {
  const cfg = resolveConfig()
  if (!cachedWidgetInfo) {
    void refreshGuildWidgetMetadata()
  }

  const inviteUrl = cfg.inviteUrl ?? cachedWidgetInfo?.inviteUrl
  const guildName = cachedWidgetInfo?.guildName

  if (!cfg.enabled) {
    return {
      ok: true,
      enabled: false,
      authenticated: true,
      authorized: true,
      pending: false,
      guildId: cfg.guildId,
      requiredRoleId: cfg.requiredRoleId,
      loginUrl: buildLoginUrl(),
    }
  }

  const session = readStoredSession()
  if (session) {
    return {
      ok: true,
      enabled: true,
      authenticated: true,
      authorized: true,
      pending: false,
      user: session.user,
      guildId: cfg.guildId,
      requiredRoleId: cfg.requiredRoleId,
      ...(guildName ? { guildName } : {}),
      ...(inviteUrl ? { inviteUrl } : {}),
      verifiedAt: session.verifiedAt,
      expiresAt: session.expiresAt,
      ...(lastAttemptAt ? { lastAttemptAt } : {}),
      loginUrl: buildLoginUrl(),
    }
  }

  return {
    ok: true,
    enabled: true,
    authenticated: lastAttemptError?.authenticated ?? false,
    authorized: false,
    pending: activeCallbackServer !== null,
    error: lastAttemptError?.error ?? "unauthenticated",
    message:
      lastAttemptError?.message ??
      "Sign in with Discord to verify your server membership and role.",
    ...(lastAttemptError?.user ? { user: lastAttemptError.user } : {}),
    guildId: cfg.guildId,
    requiredRoleId: cfg.requiredRoleId,
    ...(guildName ? { guildName } : {}),
    ...(inviteUrl ? { inviteUrl } : {}),
    ...(lastAttemptAt ? { lastAttemptAt } : {}),
    loginUrl: buildLoginUrl(activeOauthState || undefined),
  }
}

export function logout(): DiscordAuthStatus {
  cachedSession = null
  cachedMtimeMs = -1
  lastAttemptError = null
  lastAttemptAt = 0
  try {
    const file = authFilePath()
    if (existsSync(file)) rmSync(file, { force: true })
  } catch {
    /* ignore */
  }
  closeCallbackServerNow()
  notifyListeners()
  return status()
}

export const CrimecodeDiscordAuth = {
  authFilePath,
  resolveConfig,
  buildLoginUrl,
  startLoginFlow,
  handleOAuthCallback,
  isAuthorized,
  status,
  logout,
  onAuthChanged,
} as const
