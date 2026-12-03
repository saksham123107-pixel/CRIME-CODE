import { Button } from "@opencode/ui/button"
import { useDialog } from "@opencode/ui/context/dialog"
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { Tooltip } from "@opencode/ui/tooltip"
import { createEffect, createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/runtime/i18n/language"
import { authTokenFromCredentials } from "@/runtime/server/api"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { useGlobal } from "@/runtime/server/runtime"
import { showToast } from "@/shell/notifications/toast"

export type CrimecodeAccountView = {
  id: string
  index: number
  label: string
  clientLabel: string
  tlsProfile: string
  usedPercent: number
  availablePercent: number
  requestsUsed: number
  tokensUsed: number
  resetsAt: number
  createdAt: number
  lastUsedAt: number
  active: boolean
}

export type CrimecodeAccountSwitchPayload = {
  from: { id: string; index: number; label: string; availablePercent: number }
  to: { id: string; index: number; label: string; availablePercent: number }
  reason: "low_limit" | "limit_reached" | "manual_reset" | "manual_switch"
  created: boolean
  totalAccounts: number
  message: string
  at: number
}

export type CrimecodeAccountSummary = {
  active: CrimecodeAccountView
  total: number
  healthyCount: number
  maxAccounts: number
  switchThresholdPercent: number
  lastSwitch?: CrimecodeAccountSwitchPayload
}

export type CrimecodeAccountPool = {
  activeId: string
  active: CrimecodeAccountView
  accounts: CrimecodeAccountView[]
  total: number
  maxAccounts: number
  switchThresholdPercent: number
  lastSwitch?: CrimecodeAccountSwitchPayload
}

const ACCOUNTS_CHANGED_EVENT = "crimecode:accounts-changed"

export function notifyAccountsChanged() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(ACCOUNTS_CHANGED_EVENT))
  }
}

export function CrimecodeMark() {
  return (
    <span
      class="flex size-4 shrink-0 items-center justify-center rounded-[4px] bg-[#131010] ring-1 ring-inset ring-white/15"
      aria-hidden="true"
    >
      <svg viewBox="0 0 16 16" class="size-3" fill="none">
        <path d="M11.4 4.4H6.4v7.2h5" stroke="#F5F5F5" stroke-width="2.2" stroke-linecap="square" />
        <rect x="10.5" y="9.3" width="2.2" height="2.2" fill="#E11D48" />
      </svg>
    </span>
  )
}

export function CrimecodeAccountsDialog(props: {
  url: string
  headers?: Record<string, string>
  onChanged?: () => void
}) {
  const dialog = useDialog()
  const [pool, setPool] = createSignal<CrimecodeAccountPool>()
  const [loading, setLoading] = createSignal(true)
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()
  const [filter, setFilter] = createSignal("")

  const load = async () => {
    setLoading(true)
    setError(undefined)

    try {
      const response = await fetch(new URL("/_crimecode/accounts", props.url), {
        headers: props.headers,
      })

      if (!response.ok) throw new Error(`HTTP ${response.status}`)

      // SAFETY: sidecar route /_crimecode/accounts returns the typed pool snapshot.
      // oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion -- see SAFETY above
      const body = (await response.json()) as { ok?: boolean; error?: string; pool?: CrimecodeAccountPool }

      if (body.ok === false || !body.pool) throw new Error(body.error ?? "Failed to read accounts")
      setPool(body.pool)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }

  onMount(() => void load())

  const createAccounts = async (count: number) => {
    if (busy()) return
    setBusy(true)
    setError(undefined)

    try {
      const response = await fetch(new URL("/_crimecode/accounts", props.url), {
        method: "POST",
        headers: { ...props.headers, "content-type": "application/json" },
        body: JSON.stringify({ action: "create", count, switch: true }),
      })

      // SAFETY: sidecar POST /_crimecode/accounts returns the updated pool snapshot.
      // oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion -- see SAFETY above
      const body = (await response.json()) as {
        ok?: boolean
        error?: string
        added?: number
        pool?: CrimecodeAccountPool
      }

      if (!response.ok || body.ok === false) throw new Error(body.error ?? `HTTP ${response.status}`)

      if (body.pool) setPool(body.pool)
      notifyAccountsChanged()
      props.onChanged?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const switchAccount = async (id: string) => {
    if (busy()) return
    setBusy(true)
    setError(undefined)

    try {
      const response = await fetch(new URL("/_crimecode/accounts", props.url), {
        method: "POST",
        headers: { ...props.headers, "content-type": "application/json" },
        body: JSON.stringify({ action: "switch", id }),
      })

      // SAFETY: sidecar POST /_crimecode/accounts returns the updated pool snapshot.
      // oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion -- see SAFETY above
      const body = (await response.json()) as {
        ok?: boolean
        error?: string
        pool?: CrimecodeAccountPool
      }

      if (!response.ok || body.ok === false) throw new Error(body.error ?? `HTTP ${response.status}`)

      if (body.pool) setPool(body.pool)
      notifyAccountsChanged()
      props.onChanged?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const filtered = createMemo(() => {
    const current = pool()

    if (!current) return []
    const q = filter().trim().toLowerCase()

    if (!q) return current.accounts

    return current.accounts.filter(
      (acc) =>
        acc.label.toLowerCase().includes(q) ||
        acc.id.toLowerCase().includes(q) ||
        acc.tlsProfile.toLowerCase().includes(q),
    )
  })

  return (
    <Dialog size="large" containerClass="!w-[min(560px,94vw)] !max-h-[82vh]">
      <DialogHeader>
        <DialogTitleGroup
          title="CrimeCode Accounts"
          description="Multiple IDs persist side-by-side. Automatically switches when the active ID reaches ≤ 10% available."
        />
      </DialogHeader>
      <DialogBody class="flex min-h-0 flex-col gap-3 px-4 pb-2">
        <Show when={error()}>
          {(msg) => (
            <div class="rounded-[6px] border border-v2-border-border-muted bg-v2-state-bg-danger/10 px-3 py-2 text-[12px] text-v2-state-fg-danger">
              {msg()}
            </div>
          )}
        </Show>

        <Show when={pool()} fallback={<div class="py-6 text-center text-[12px] text-v2-text-text-muted">{loading() ? "Loading accounts…" : "Unavailable"}</div>}>
          {(current) => (
            <>
              <div class="flex flex-col gap-2 rounded-lg border border-v2-border-border-base bg-v2-background-bg-layer-01 p-3">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <span class="text-[13px] font-[580] text-v2-text-text-base">{current().active.label}</span>
                    <span class="rounded bg-v2-background-bg-layer-03 px-1.5 py-0.5 text-[10px] font-[530] text-v2-text-text-muted">
                      ACTIVE · {current().active.tlsProfile}
                    </span>
                  </div>
                  <span
                    class="text-[12px] font-[580] tabular-nums"
                    classList={{
                      "text-v2-state-fg-danger": current().active.availablePercent <= current().switchThresholdPercent,
                      "text-v2-text-text-success": current().active.availablePercent > current().switchThresholdPercent,
                    }}
                  >
                    {current().active.availablePercent}% available
                  </span>
                </div>
                <div class="flex h-2 w-full overflow-hidden rounded-[3px] bg-v2-background-bg-layer-03">
                  <div
                    class="h-full transition-[width] duration-200"
                    classList={{
                      "bg-v2-state-fg-danger": current().active.availablePercent <= current().switchThresholdPercent,
                      "bg-v2-background-bg-accent": current().active.availablePercent > current().switchThresholdPercent,
                    }}
                    style={{ width: `${current().active.availablePercent}%` }}
                  />
                </div>
                <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-v2-text-text-muted">
                  <span>
                    Pool: {current().total} / {current().maxAccounts} IDs · Auto-switch at ≤{" "}
                    {current().switchThresholdPercent}%
                  </span>
                  <Show when={current().lastSwitch}>
                    {(sw) => <span class="truncate text-v2-text-text-faint">{sw().message}</span>}
                  </Show>
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-1.5">
                <Button variant="submit" size="small" disabled={busy()} onClick={() => void createAccounts(1)}>
                  + New Account (100%)
                </Button>
                <Show when={current().total + 10 <= current().maxAccounts}>
                  <Button variant="neutral" size="small" disabled={busy()} onClick={() => void createAccounts(10)}>
                    +10 IDs
                  </Button>
                </Show>
                <Show when={current().total + 50 <= current().maxAccounts}>
                  <Button variant="neutral" size="small" disabled={busy()} onClick={() => void createAccounts(50)}>
                    +50 IDs
                  </Button>
                </Show>
                <Show when={current().total + 100 <= current().maxAccounts}>
                  <Button variant="neutral" size="small" disabled={busy()} onClick={() => void createAccounts(100)}>
                    +100 IDs
                  </Button>
                </Show>
                <input
                  type="search"
                  placeholder="Filter IDs…"
                  value={filter()}
                  onInput={(e) => setFilter(e.currentTarget.value)}
                  class="ml-auto h-7 w-36 rounded-[6px] border border-v2-border-border-muted bg-v2-background-bg-base px-2 text-[12px] text-v2-text-text-base outline-none focus:border-v2-border-border-focus"
                />
              </div>

              <div class="flex max-h-[300px] flex-col gap-1 overflow-y-auto rounded-lg border border-v2-border-border-base bg-v2-background-bg-base p-1.5">
                <For each={filtered()}>
                  {(item) => (
                    <button
                      type="button"
                      disabled={busy() || item.active}
                      onClick={() => void switchAccount(item.id)}
                      class="flex items-center justify-between gap-3 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] transition-colors hover:bg-v2-background-bg-layer-02 disabled:cursor-default"
                      classList={{
                        "bg-v2-background-bg-layer-02": item.active,
                      }}
                    >
                      <div class="flex min-w-0 items-center gap-2">
                        <span
                          class="size-2 shrink-0 rounded-full"
                          classList={{
                            "bg-v2-text-text-success": item.availablePercent > current().switchThresholdPercent,
                            "bg-v2-state-fg-danger": item.availablePercent <= current().switchThresholdPercent,
                          }}
                        />
                        <span class="truncate font-[530] text-v2-text-text-base">{item.label}</span>
                        <span class="text-[11px] text-v2-text-text-faint">{item.tlsProfile}</span>
                      </div>
                      <div class="flex shrink-0 items-center gap-2.5">
                        <div class="hidden h-1.5 w-16 overflow-hidden rounded-full bg-v2-background-bg-layer-03 sm:flex">
                          <div
                            class="h-full"
                            classList={{
                              "bg-v2-state-fg-danger": item.availablePercent <= current().switchThresholdPercent,
                              "bg-v2-background-bg-accent": item.availablePercent > current().switchThresholdPercent,
                            }}
                            style={{ width: `${item.availablePercent}%` }}
                          />
                        </div>
                        <span class="w-12 text-right font-[530] tabular-nums text-v2-text-text-muted">
                          {item.availablePercent}%
                        </span>
                        <span class="w-12 text-right text-[11px] text-v2-text-text-faint">
                          {item.active ? "Active" : "Switch"}
                        </span>
                      </div>
                    </button>
                  )}
                </For>
              </div>
            </>
          )}
        </Show>
      </DialogBody>
      <DialogFooter>
        <div class="flex-1" />
        <Button variant="ghost" onClick={() => dialog.close()}>
          Done
        </Button>
      </DialogFooter>
    </Dialog>
  )
}

// CrimeCode Usage reset & active account indicator in the session header.
// Pressing "Usage reset" creates a new account ID (e.g. User 2 at 100%)
// without deleting old accounts, wiping sessions, or reloading the app.
export function CrimecodeUsageReset(props: { compact?: boolean }) {
  const language = useLanguage()
  const servers = useServers()
  const global = useGlobal()
  const dialog = useDialog()
  const [summary, setSummary] = createSignal<CrimecodeAccountSummary>()
  const [s, set] = createStore({
    running: false,
    done: false,
    failed: false,
    errorMsg: "",
  })

  const targets = createMemo(() =>
    servers.list.flatMap((conn) => {
      const http = ServerConnection.http(conn)

      return http?.url ? [{ conn, http }] : []
    }),
  )

  const buildHeaders = (http: ServerConnection.HttpBase) => {
    const out: Record<string, string> = {}

    if (http.password) {
      out.authorization = `Basic ${authTokenFromCredentials({ password: http.password })}`
    }

    return out
  }

  const refreshSummary = async () => {
    const first = targets()[0]

    if (!first) return

    try {
      const response = await fetch(new URL("/_crimecode/free-route", first.http.url), {
        headers: buildHeaders(first.http),
      })

      if (!response.ok) return

      // SAFETY: sidecar /_crimecode/free-route includes the active account summary.
      // oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion -- see SAFETY above
      const body = (await response.json()) as { accounts?: CrimecodeAccountSummary }

      if (body.accounts) setSummary(body.accounts)
    } catch {
      /* server starting up */
    }
  }

  createEffect(() => {
    if (targets().length === 0) return
    void refreshSummary()
  })

  onMount(() => {
    const onLocalChange = () => void refreshSummary()
    window.addEventListener(ACCOUNTS_CHANGED_EVENT, onLocalChange)
    onCleanup(() => window.removeEventListener(ACCOUNTS_CHANGED_EVENT, onLocalChange))
  })

  // Listen for live account switches (including automatic <= 10% threshold
  // switches while an agent turn is streaming) and surface a non-blocking toast.
  let lastToastAt = 0
  let lastToastKey = ""
  createEffect(() => {
    const cleanups = targets().flatMap(({ conn }) => {
      const ctx = global.serverCtx(ServerConnection.key(conn))

      if (!ctx) return []

      const off = ctx.sdk.event.on("crimecode.account.switched", (event) => {
        void refreshSummary()
        const key = `${event.data.from.id}->${event.data.to.id}:${event.data.reason}`
        const now = Date.now()

        if (key === lastToastKey && now - lastToastAt < 1_500) return
        lastToastKey = key
        lastToastAt = now
        showToast({
          variant: "success",
          title: `Switching ${event.data.to.label} (${event.data.to.availablePercent}%)`,
          description: `${event.data.from.label}: ${event.data.from.availablePercent}% available`,
        })
      })

      return [off]
    })

    onCleanup(() => cleanups.forEach((off) => off()))
  })

  const openAccounts = () => {
    const first = targets()[0]

    if (!first) return
    dialog.show(() => (
      <CrimecodeAccountsDialog
        url={first.http.url}
        headers={buildHeaders(first.http)}
        onChanged={() => void refreshSummary()}
      />
    ))
  }

  const trigger = async () => {
    if (s.running) return
    set({ running: true, done: false, failed: false, errorMsg: "" })
    let hit = 0
    let lastError = ""
    const list = targets()

    try {
      for (const { http } of list) {
        const headers = { ...buildHeaders(http), "content-type": "application/json" }
        const url = new URL("/_crimecode/reset-limits?mode=account", http.url)
        const response = await fetch(url, { method: "POST", headers })

        if (response.ok) {
          // SAFETY: sidecar /_crimecode/reset-limits returns structured JSON status and new account summary.
          // oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion -- see SAFETY above
          const body = (await response.json().catch(() => null)) as {
            ok?: boolean
            error?: string
            handler_error?: string
            accounts?: CrimecodeAccountSummary
            switch_message?: string
          } | null

          if (body && body.ok === false) {
            lastError = body.error || body.handler_error || "reset failed"
            continue
          }
          hit++

          if (body?.accounts) setSummary(body.accounts)

          if (body?.switch_message) lastError = body.switch_message
          continue
        }

        let msg = ""

        try {
          // SAFETY: error body may carry an error string.
          // oxlint-disable-next-line anti-slop/require-safety-comment-for-type-assertion -- see SAFETY above
          const errBody = (await response.json()) as { error?: string }

          if (errBody?.error) msg = errBody.error
        } catch {}

        if (!msg) msg = `HTTP ${response.status}`
        lastError = msg
      }

      if (hit === 0) {
        if (list.length === 0) throw new Error("no backend connected — open a project first")
        throw new Error(lastError || "reset failed")
      }

      notifyAccountsChanged()
      set({ running: false, done: true, failed: false, errorMsg: lastError })
      setTimeout(() => {
        set({ running: false, done: false, failed: false, errorMsg: "" })
      }, 2200)
    } catch (err) {
      const msg = err instanceof Error ? err.message : lastError || "reset failed"
      set({ running: false, done: false, failed: true, errorMsg: msg })
      setTimeout(() => set({ running: false, done: false, failed: false, errorMsg: "" }), 5000)
    }
  }

  const resetLabel = () => {
    if (s.running) return language.t("crimecode.reset.running")

    if (s.done) return language.t("crimecode.reset.done")

    if (s.failed) {
      if (!s.errorMsg) return language.t("crimecode.reset.retry")

      return s.errorMsg.length > 16 ? `${s.errorMsg.slice(0, 13)}…` : s.errorMsg
    }

    return language.t("crimecode.reset.label")
  }

  const accountBadgeLabel = () => {
    const current = summary()

    if (!current) return undefined

    if (props.compact) return `U${current.active.index} · ${current.active.availablePercent}%`

    return `${current.active.label} · ${current.active.availablePercent}%`
  }

  return (
    <div class="flex shrink-0 items-center gap-0.5">
      <Show when={summary()}>
        {(current) => (
          <Tooltip
            value={`${current().active.label} (${current().active.availablePercent}% available) · ${current().total}/${current().maxAccounts} IDs · Click to manage or switch accounts`}
            placement="bottom"
          >
            <Button
              data-slot="crimecode-account-pill"
              type="button"
              variant="ghost-muted"
              class="shrink-0 tabular-nums"
              style={{
                padding: props.compact ? "0 5px" : "0 7px",
                color:
                  current().active.availablePercent <= current().switchThresholdPercent
                    ? "var(--v2-state-fg-danger)"
                    : undefined,
              }}
              onClick={openAccounts}
              aria-label="Manage CrimeCode accounts"
            >
              <span class="whitespace-nowrap text-[11px] font-[530]">{accountBadgeLabel()}</span>
            </Button>
          </Tooltip>
        )}
      </Show>

      <Tooltip value={s.errorMsg || language.t("crimecode.reset.aria")} placement="bottom">
        <Button
          data-slot="crimecode-usage-reset"
          type="button"
          variant="ghost-muted"
          class="group shrink-0"
          style={{
            padding: props.compact ? "0 6px" : "0 7px",
            color: s.failed ? "var(--v2-state-fg-danger)" : s.done ? "var(--v2-text-text-success)" : undefined,
          }}
          onClick={() => void trigger()}
          disabled={s.running}
          aria-busy={s.running}
          aria-label={language.t("crimecode.reset.aria")}
          title={s.errorMsg || undefined}
        >
          <span class="flex items-center gap-2 whitespace-nowrap">
            <span class="relative flex items-center justify-center">
              <CrimecodeMark />
              <Show when={s.running}>
                <span
                  aria-hidden="true"
                  class="absolute -inset-0.5 animate-spin rounded-full border-[1.5px] border-current border-t-transparent opacity-80"
                />
              </Show>
            </span>
            <Show when={!props.compact}>
              <span>{resetLabel()}</span>
            </Show>
          </span>
        </Button>
      </Tooltip>
    </div>
  )
}
