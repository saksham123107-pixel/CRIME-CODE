import { createEffect, on, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { createSimpleContext } from "./helper"
import { useClient } from "./client"
import { useEvent } from "./event"
import { useToast } from "../ui/toast"
import { errorMessage } from "../util/error"

export type CrimecodeEgress = "warp" | "tor"

export type CrimecodeSettings = {
  autoRotate: boolean
  autoRotateMaxPerHour: number
  freeFallback: boolean
  forceTor: boolean
  egress: CrimecodeEgress
}

export type CrimecodeSettingKey = "autoRotate" | "freeFallback" | "forceTor" | "egress"
export type CrimecodeSettingSource = "env" | "file" | "default"

export type CrimecodeDependency = {
  id: "warp" | "tor" | "impersonate"
  name: string
  installed: boolean
  path?: string
  detail: string
  hint: string
}

export type CrimecodeFreeRoute = {
  cooling: boolean
  until?: number
  lastLimitAt?: number
  lastFallback?: { provider: "deepseek" | "pollinations"; at: number }
}

export type CrimecodeAccountItem = {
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

export type CrimecodeAccountSwitch = {
  from: { id: string; index: number; label: string; availablePercent: number }
  to: { id: string; index: number; label: string; availablePercent: number }
  reason: "low_limit" | "limit_reached" | "manual_reset" | "manual_switch"
  created: boolean
  totalAccounts: number
  message: string
  at: number
}

export type CrimecodeAccountSummary = {
  active: CrimecodeAccountItem
  total: number
  healthyCount: number
  maxAccounts: number
  switchThresholdPercent: number
  lastSwitch?: CrimecodeAccountSwitch
}

export type CrimecodeAccountPool = {
  activeId: string
  active: CrimecodeAccountItem
  accounts: CrimecodeAccountItem[]
  total: number
  maxAccounts: number
  switchThresholdPercent: number
  lastSwitch?: CrimecodeAccountSwitch
}

const fallbackLabel = (provider: NonNullable<CrimecodeFreeRoute["lastFallback"]>["provider"]) =>
  provider === "deepseek" ? "DeepSeek" : "Pollinations"

export type CrimecodeProfileScope = "universal" | "model"

export type CrimecodeProfile = {
  id: string
  name: string
  description: string
  scope: CrimecodeProfileScope
  match?: string[]
}

export type CrimecodeProfileInfo = CrimecodeProfile & { length: number }

export type CrimecodeDiscordStatus = {
  enabled: boolean
  authenticated: boolean
  authorized: boolean
  error?: "unauthenticated" | "not_in_server" | "missing_role" | "discord_error"
  message?: string
  user?: {
    id: string
    username: string
    globalName?: string
  }
  guildId: string
  requiredRoleId: string
  guildName?: string
}

export type CrimecodePayload = {
  ok: boolean
  settings: CrimecodeSettings
  sources: Record<CrimecodeSettingKey, CrimecodeSettingSource>
  settingsPath: string
  autoJb: {
    enabled: boolean
    custom: boolean
    selection: string
    profiles: CrimecodeProfileInfo[]
    active: CrimecodeProfileInfo
    length: number
    defaultLength: number
    max: number
  }
  dependencies: CrimecodeDependency[]
  proxy: {
    configured: boolean
    value?: string
  }
  missing: number
  freeRoute?: CrimecodeFreeRoute
  accounts?: CrimecodeAccountSummary
  discord?: CrimecodeDiscordStatus
}

type State = {
  status: "idle" | "loading" | "ready" | "error"
  data?: CrimecodePayload
  error?: string
  saving: boolean
}

export const { use: useCrimecode, provider: CrimecodeProvider } = createSimpleContext({
  name: "Crimecode",
  init: () => {
    const client = useClient()
    const event = useEvent()
    const toast = useToast()
    const [store, setStore] = createStore<State>({ status: "idle", saving: false })

    async function call<T>(path: string, init?: RequestInit) {
      const base = client.url
      if (!base) throw new Error("The CrimeCode server endpoint is unavailable")
      const headers = new Headers(client.headers)
      if (init?.body !== undefined) headers.set("content-type", "application/json")
      new Headers(init?.headers).forEach((value, key) => headers.set(key, value))
      const response = await fetch(new URL(path, base), { ...init, headers })
      const body = (await response.json().catch(() => undefined)) as ({ ok?: boolean; error?: string } & T) | undefined
      if (!response.ok || !body || body.ok === false)
        throw new Error(body?.error ?? `CrimeCode server returned ${response.status}`)
      return body
    }

    const refresh = async (forceDeps = false) => {
      if (!client.url) {
        setStore({ status: "error", error: "The CrimeCode server endpoint is unavailable" })
        return
      }
      if (!store.data) setStore("status", "loading")
      try {
        const body = await call<CrimecodePayload>(forceDeps ? "/_crimecode/settings?refresh=1" : "/_crimecode/settings")
        setStore({ status: "ready", data: body, error: undefined })
      } catch (error) {
        setStore({ status: store.data ? "ready" : "error", error: errorMessage(error) })
      }
    }

    async function mutate<T>(work: () => Promise<T>) {
      if (store.saving) throw new Error("A CrimeCode setting is already being saved")
      setStore("saving", true)
      try {
        return await work()
      } finally {
        setStore("saving", false)
      }
    }

    const update = (patch: Partial<CrimecodeSettings>) =>
      mutate(async () => {
        const body = await call<CrimecodePayload>("/_crimecode/settings", {
          method: "POST",
          body: JSON.stringify(patch),
        })
        setStore({ status: "ready", data: body, error: undefined })
        return body
      })

    const setAutoJb = (enabled: boolean) =>
      mutate(async () => {
        await call(`/_crimecode/abliterated?enabled=${enabled ? 1 : 0}`, { method: "POST" })
        await refresh()
      })

    const setProfile = (profile: string) =>
      mutate(async () => {
        await call("/_crimecode/abliterated/content", {
          method: "POST",
          body: JSON.stringify({ profile }),
        })
        await refresh()
      })

    const resetInstructions = () =>
      mutate(async () => {
        await call("/_crimecode/abliterated/content", {
          method: "POST",
          body: JSON.stringify({ reset: true }),
        })
        await refresh()
      })

    const resetLimits = () =>
      mutate(async () => {
        // Creates a new account ID (100% available) and switches to it while
        // keeping all existing accounts and sessions intact.
        const result = await call<{ account?: CrimecodeAccountItem; switch_message?: string }>("/_crimecode/reset-limits", {
          method: "POST",
        })
        await refresh()
        return result
      })

    const listAccounts = async () => {
      const result = await call<{ pool: CrimecodeAccountPool }>("/_crimecode/accounts")
      return result.pool
    }

    const switchAccount = (id: string) =>
      mutate(async () => {
        const result = await call<{ account: CrimecodeAccountItem; pool: CrimecodeAccountPool }>("/_crimecode/accounts", {
          method: "POST",
          body: JSON.stringify({ action: "switch", id }),
        })
        await refresh()
        return result
      })

    const createAccounts = (count = 1) =>
      mutate(async () => {
        const result = await call<{ pool: CrimecodeAccountPool; added?: number }>("/_crimecode/accounts", {
          method: "POST",
          body: JSON.stringify({ action: "create", count, switch: true }),
        })
        await refresh()
        return result
      })

    const retryFreeRoute = () =>
      mutate(async () => {
        await call("/_crimecode/free-route/retry", { method: "POST" })
        await refresh()
      })

    const logoutDiscord = () =>
      mutate(async () => {
        await call("/_crimecode/discord-auth/logout", { method: "POST" })
        await refresh()
      })

    let lastNotice = 0
    onCleanup(
      event.on("crimecode.fallback.used", (fallback) => {
        if (store.data)
          setStore("data", "freeRoute", {
            ...(store.data.freeRoute ?? { cooling: false }),
            lastFallback: { provider: fallback.data.provider, at: fallback.data.at },
          })
        void refresh()
        const now = Date.now()
        if (now - lastNotice < 10_000) return
        lastNotice = now
        toast.show({
          title: "Fallback in use",
          message: `opencode.ai refused the free request; this reply is from ${fallbackLabel(fallback.data.provider)}.`,
          variant: "warning",
          duration: 8_000,
        })
      }),
    )

    onCleanup(
      event.on("crimecode.account.switched", (switched) => {
        void refresh()
        toast.show({
          title: `Switching ${switched.data.to.label} (${switched.data.to.availablePercent}%)`,
          message: `${switched.data.from.label}: ${switched.data.from.availablePercent}% available · ${switched.data.totalAccounts} IDs`,
          variant: "info",
          duration: 6_000,
        })
      }),
    )

    createEffect(
      on(
        () => client.url,
        (url) => {
          if (url) void refresh()
        },
      ),
    )

    return {
      data: () => store.data,
      status: () => store.status,
      error: () => store.error,
      saving: () => store.saving,
      missing: () => store.data?.missing ?? 0,
      refresh,
      update,
      setAutoJb,
      setProfile,
      resetInstructions,
      resetLimits,
      listAccounts,
      switchAccount,
      createAccounts,
      retryFreeRoute,
      logoutDiscord,
    }
  },
})
