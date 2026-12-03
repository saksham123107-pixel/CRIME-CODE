import { createEffect, createMemo, createSignal, onCleanup, Show } from "solid-js"
import { usePlatform } from "@/runtime/platform/platform"
import { authTokenFromCredentials } from "@/runtime/server/api"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { showToast } from "@/shell/notifications/toast"

type DiscordErrorCode = "unauthenticated" | "not_in_server" | "missing_role" | "discord_error"

type DiscordUser = {
  id: string
  username: string
  globalName?: string
  avatarUrl?: string
}

type DiscordStatus = {
  ok: boolean
  enabled: boolean
  authenticated: boolean
  authorized: boolean
  pending: boolean
  error?: DiscordErrorCode
  message?: string
  user?: DiscordUser
  guildId: string
  requiredRoleId: string
  guildName?: string
  inviteUrl?: string
  verifiedAt?: number
  expiresAt?: number
  loginUrl: string
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function CrimecodeDiscordGate() {
  const servers = useServers()
  const platform = usePlatform()

  const [loaded, setLoaded] = createSignal(false)
  const [busy, setBusy] = createSignal(false)
  const [status, setStatus] = createSignal<DiscordStatus | undefined>(undefined)

  const primaryServer = createMemo(() => {
    for (const conn of servers.list) {
      const http = ServerConnection.http(conn)
      if (http?.url && !http.url.endsWith(":0")) return http
    }
    return undefined
  })

  const authHeaders = (http: ServerConnection.HttpBase): Record<string, string> | undefined => {
    if (!http.password) return undefined
    return { authorization: `Basic ${authTokenFromCredentials({ password: http.password })}` }
  }

  const refreshStatus = async () => {
    const http = primaryServer()
    if (!http?.url) return
    try {
      const res = await fetch(new URL("/_crimecode/discord-auth/status", http.url), {
        headers: authHeaders(http),
      })
      if (!res.ok) return
      const raw: unknown = await res.json()
      if (!isPlainRecord(raw) || typeof raw.authorized !== "boolean") return
      // SAFETY: narrowed server payload shape from /_crimecode/discord-auth/status.
      const next = raw as unknown as DiscordStatus
      const wasUnauthorized = status()?.authorized === false
      setStatus(next)
      setLoaded(true)
      if (wasUnauthorized && next.authorized && next.user) {
        showToast({
          variant: "success",
          title: `Welcome @${next.user.username}`,
          description: "Discord server membership & role verified.",
        })
      }
    } catch {
      /* sidecar still warming up */
    }
  }

  createEffect(() => {
    const http = primaryServer()
    if (!http?.url) return
    void refreshStatus()
  })

  // Fast poll ONLY while gate is locked or OAuth browser flow is pending; zero polling once unlocked!
  createEffect(() => {
    const st = status()
    if (!loaded() || (st && st.authorized)) return
    const intervalMs = st?.pending ? 1200 : 3500
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden" && !status()?.pending) return
      void refreshStatus()
    }, intervalMs)
    onCleanup(() => clearInterval(timer))
  })

  const openUrl = (url: string) => {
    if (platform.openBrowser) {
      void platform.openBrowser(url).catch(() => platform.openExternal(url))
      return
    }
    platform.openExternal(url)
  }

  const startVerification = async () => {
    const http = primaryServer()
    if (!http?.url || busy()) return
    setBusy(true)
    try {
      const res = await fetch(new URL("/_crimecode/discord-auth/start", http.url), {
        method: "POST",
        headers: authHeaders(http),
      })
      const raw: unknown = await res.json().catch(() => null)
      if (isPlainRecord(raw) && typeof raw.loginUrl === "string") {
        openUrl(raw.loginUrl)
      } else if (status()?.loginUrl) {
        openUrl(status()!.loginUrl)
      }
      await refreshStatus()
    } catch (err) {
      showToast({
        variant: "error",
        title: "Could not start Discord login",
        description: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setBusy(false)
    }
  }

  const signOut = async () => {
    const http = primaryServer()
    if (!http?.url) return
    try {
      await fetch(new URL("/_crimecode/discord-auth/logout", http.url), {
        method: "POST",
        headers: authHeaders(http),
      })
      await refreshStatus()
    } catch {
      /* ignore */
    }
  }

  const locked = () => {
    const st = status()
    if (!loaded() || !st) return false
    return st.enabled && !st.authorized
  }

  return (
    <>
      {/* Subtle verified Discord badge in top bar when unlocked */}
      <Show when={loaded() && status()?.enabled && status()?.authorized && status()?.user}>
        <button
          type="button"
          data-slot="crimecode-discord-badge"
          onClick={() => {
            if (typeof window !== "undefined" && window.confirm(`Sign out Discord (@${status()!.user!.username})?`)) {
              void signOut()
            }
          }}
          title={`Verified Discord: @${status()!.user!.username} (click to switch Discord account)`}
          style={{
            position: "fixed",
            top: "6px",
            right: "148px",
            "z-index": "9997",
            display: "inline-flex",
            "align-items": "center",
            gap: "6px",
            padding: "2px 9px",
            "border-radius": "999px",
            background: "rgba(16, 16, 22, 0.85)",
            border: "1px solid rgba(46, 46, 58, 0.85)",
            color: "#D4D4DC",
            "font-size": "10.5px",
            "font-weight": "500",
            cursor: "pointer",
          }}
          class="[app-region:no-drag]"
        >
          <span
            style={{
              width: "6px",
              height: "6px",
              "border-radius": "50%",
              background: "#10B981",
              display: "inline-block",
            }}
          />
          <span>@{status()!.user!.username}</span>
        </button>
      </Show>

      {/* Full-Screen Matte-Black Discord Server + Role Gate on CrimeCode Opening */}
      <Show when={locked()}>
        <div
          data-component="crimecode-discord-gate"
          style={{
            position: "fixed",
            inset: "0",
            "z-index": "9995",
            display: "flex",
            "flex-direction": "column",
            background: "#08080A",
            color: "#F4F4F6",
            "user-select": "none",
          }}
        >
          {/* Top drag strip so native window controls (minimize/close/move) stay accessible */}
          <div
            style={{
              height: "44px",
              width: "100%",
              "flex-shrink": "0",
              display: "flex",
              "align-items": "center",
              "padding-inline": "18px",
              "border-bottom": "1px solid #181820",
              background: "#0A0A0D",
            }}
            class="[app-region:drag]"
          >
            <span
              style={{
                width: "7px",
                height: "7px",
                "border-radius": "50%",
                background: status()?.error === "not_in_server" || status()?.error === "missing_role" ? "#E11D48" : "#F2F2F5",
                "margin-right": "9px",
              }}
            />
            <span
              style={{
                "font-size": "10.5px",
                "font-weight": "600",
                "letter-spacing": "0.08em",
                color: "#787886",
              }}
            >
              CRIMECODE · DISCORD ACCESS VERIFICATION
            </span>
          </div>

          <div
            style={{
              flex: "1",
              display: "grid",
              "place-items": "center",
              padding: "24px",
              overflow: "auto",
            }}
          >
            <div
              style={{
                width: "100%",
                "max-width": "460px",
                background: "#101015",
                border: "1px solid #22222C",
                "border-radius": "16px",
                padding: "30px 28px 26px",
                "box-shadow": "0 28px 70px rgba(0, 0, 0, 0.78)",
              }}
              class="[app-region:no-drag]"
            >
              {/* Header Lockup */}
              <div style={{ display: "flex", "align-items": "center", gap: "13px", "margin-bottom": "18px" }}>
                <div
                  style={{
                    width: "44px",
                    height: "44px",
                    "border-radius": "11px",
                    background: "linear-gradient(135deg, #1B1B24, #0E0E13)",
                    border: "1px solid #323240",
                    display: "grid",
                    "place-items": "center",
                    "font-weight": "700",
                    "font-size": "15px",
                    color: "#F4F4F6",
                  }}
                >
                  CC
                </div>
                <div>
                  <div style={{ "font-size": "19px", "font-weight": "700", "letter-spacing": "-0.02em" }}>
                    Unlock CrimeCode
                  </div>
                  <div style={{ "font-size": "12px", color: "#8E8E9C", "margin-top": "2px" }}>
                    {status()?.guildName
                      ? `Official Server: ${status()!.guildName}`
                      : "Discord Server Membership & Role Gate"}
                  </div>
                </div>
              </div>

              <p style={{ margin: "0 0 18px", "font-size": "13px", "line-height": "1.6", color: "#A6A6B4" }}>
                To use CrimeCode and send messages, verify your Discord account. Access is granted automatically when
                you are in the official Discord server and hold the verified member role.
              </p>

              {/* Two-Check Checklist */}
              <div
                style={{
                  background: "#0B0B0F",
                  border: "1px solid #1E1E27",
                  "border-radius": "11px",
                  padding: "13px 14px",
                  "margin-bottom": "16px",
                  display: "flex",
                  "flex-direction": "column",
                  gap: "9px",
                }}
              >
                <div style={{ display: "flex", "align-items": "center", "justify-content": "space-between", "font-size": "12px" }}>
                  <span style={{ color: "#D4D4DC" }}>1. Member of Discord Server</span>
                  <span
                    style={{
                      "font-family": "monospace",
                      "font-size": "10.5px",
                      color:
                        status()?.error === "not_in_server"
                          ? "#F43F5E"
                          : status()?.error === "missing_role"
                            ? "#10B981"
                            : "#6C6C7A",
                    }}
                  >
                    {status()?.error === "not_in_server"
                      ? "NOT IN SERVER"
                      : status()?.error === "missing_role"
                        ? "PASSED ✓"
                        : "REQUIRED"}
                  </span>
                </div>
                <div style={{ height: "1px", background: "#181820" }} />
                <div style={{ display: "flex", "align-items": "center", "justify-content": "space-between", "font-size": "12px" }}>
                  <span style={{ color: "#D4D4DC" }}>2. Verified Access Role</span>
                  <span
                    style={{
                      "font-family": "monospace",
                      "font-size": "10.5px",
                      color: status()?.error === "missing_role" ? "#F43F5E" : "#6C6C7A",
                    }}
                  >
                    {status()?.error === "missing_role" ? "MISSING ROLE" : "REQUIRED"}
                  </span>
                </div>
              </div>

              {/* Error / Denied Feedback Banner */}
              <Show when={status()?.error && status()?.error !== "unauthenticated"}>
                <div
                  style={{
                    background: "rgba(225, 29, 72, 0.10)",
                    border: "1px solid rgba(225, 29, 72, 0.35)",
                    "border-radius": "10px",
                    padding: "11px 13px",
                    "margin-bottom": "16px",
                    "font-size": "12px",
                    "line-height": "1.5",
                    color: "#FDA4AF",
                  }}
                >
                  <div style={{ "font-weight": "600", "margin-bottom": "3px", color: "#FFE4E6" }}>
                    {status()?.error === "not_in_server"
                      ? "Join the Discord server first"
                      : status()?.error === "missing_role"
                        ? "Required Discord role missing"
                        : "Verification failed"}
                  </div>
                  <div>{status()?.message}</div>
                </div>
              </Show>

              {/* Pending Browser Banner */}
              <Show when={status()?.pending}>
                <div
                  style={{
                    background: "#14141C",
                    border: "1px solid #2C2C3A",
                    "border-radius": "10px",
                    padding: "10px 13px",
                    "margin-bottom": "16px",
                    "font-size": "12px",
                    color: "#C4C4D0",
                  }}
                >
                  Waiting for Discord authorization in your browser… CrimeCode will unlock automatically as soon as you
                  approve.
                </div>
              </Show>

              {/* Primary & Invite Actions */}
              <div style={{ display: "flex", "flex-direction": "column", gap: "9px" }}>
                <button
                  type="button"
                  disabled={busy()}
                  onClick={() => void startVerification()}
                  style={{
                    width: "100%",
                    padding: "11px 18px",
                    "border-radius": "9px",
                    background: "#F2F2F5",
                    border: "1px solid #FFFFFF",
                    color: "#09090B",
                    "font-size": "13px",
                    "font-weight": "600",
                    cursor: busy() ? "wait" : "pointer",
                  }}
                >
                  {busy()
                    ? "Opening Discord…"
                    : status()?.pending
                      ? "Re-open Discord Login  →"
                      : status()?.error === "not_in_server" || status()?.error === "missing_role"
                        ? "Verify Again with Discord  →"
                        : "Continue with Discord  →"}
                </button>

                <Show when={status()?.inviteUrl}>
                  <button
                    type="button"
                    onClick={() => openUrl(status()!.inviteUrl!)}
                    style={{
                      width: "100%",
                      padding: "9px 16px",
                      "border-radius": "9px",
                      background: "#17171E",
                      border: "1px solid #2B2B38",
                      color: "#E4E4EC",
                      "font-size": "12.5px",
                      "font-weight": "500",
                      cursor: "pointer",
                    }}
                  >
                    Join Official Discord Server
                  </button>
                </Show>
              </div>
            </div>
          </div>
        </div>
      </Show>
    </>
  )
}
