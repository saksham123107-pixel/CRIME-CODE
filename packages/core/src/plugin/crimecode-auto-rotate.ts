export * as CrimecodeAutoRotatePlugin from "./crimecode-auto-rotate.js"

import { define } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Integration } from "@opencode/schema/integration"
import { CrimecodeAccounts } from "@opencode/util/crimecode-accounts"
import { resolved } from "@opencode/util/crimecode-settings"
import { Effect } from "effect"
import { Credential } from "../credential.js"
import { rotateEgress } from "../crimecode-egress.js"

// CrimeCode automatic account switcher + egress rotation.
//
// 1. Tracks per-request allowance across the CrimeCode multi-account pool
//    (User 1..250). When the active account drops to <= 10% available (e.g.
//    "User 1: 10% available — Switching to User 2 (100%)"), it switches
//    automatically without resetting sessions or interrupting the run.
// 2. On a 429 or 403 quota refusal, marks the active CrimeCode account as
//    exhausted (0% available), immediately switches to the next healthy 100%
//    account, rotates any multi-credential provider login stored in
//    Credential.Service, and (for opencode.ai when autoRotate is enabled)
//    cycles the configured egress tunnel in the background.

const rotationHistory: number[] = []
let rotationInFlight: Promise<void> | undefined

function allowRotation(maxPerHour: number): boolean {
  const cutoff = Date.now() - 3600_000
  while (rotationHistory.length && rotationHistory[0]! < cutoff) rotationHistory.shift()
  return rotationHistory.length < maxPerHour
}

function doRotation(): Promise<void> {
  if (rotationInFlight) return rotationInFlight
  rotationHistory.push(Date.now())
  rotationInFlight = rotateEgress()
    .then((outcome) => {
      if (outcome.status === "failed" || outcome.status === "skipped") {
        console.warn(`[crimecode-auto-rotate] ${outcome.mode} ${outcome.status}: ${JSON.stringify(outcome)}`)
      }
    })
    .catch((error: unknown) => {
      console.warn(`[crimecode-auto-rotate] rotation threw: ${String(error)}`)
    })
    .finally(() => {
      rotationInFlight = undefined
    })
  return rotationInFlight
}

function isOpencodeURL(url: string): boolean {
  try {
    const h = new URL(url).hostname.toLowerCase()
    return h === "opencode.ai" || h.endsWith(".opencode.ai")
  } catch {
    return false
  }
}

async function readBody(response: Response): Promise<string> {
  try {
    const clone = response.clone()
    return await clone.text()
  } catch {
    return ""
  }
}

function parseRetryAfterMs(headers: Headers): number | undefined {
  const raw = headers.get("retry-after")
  if (!raw) return undefined
  const seconds = Number(raw)
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000
  const date = Date.parse(raw)
  if (Number.isFinite(date) && date > Date.now()) return date - Date.now()
  return undefined
}

const QUOTA_BODY =
  /FreeUsageLimit|BudgetLimit|GoUsageLimit|subscription_sharing_usage_limit_exceeded|usage limit|limit reached|quota exceeded/i

const QUOTA_ERROR_TYPES = new Set([
  "provider.free-limit",
  "provider.quota",
  "provider.budget-limit",
  "provider.go-limit",
  "provider.chatgpt-limit",
  "provider.rate-limit",
])

let lastExhaustedSwitchAt = 0

export const Plugin = define({
  id: "crimecode.auto-rotate",
  effect: Effect.fn("CrimecodeAutoRotatePlugin")(function* (ctx) {
    const credentialService = yield* Credential.Service

    const rotateStoredProviderCredential = (providerID: string) =>
      Effect.gen(function* () {
        const candidates = [providerID, providerID === "opencode-go" ? "opencode" : undefined].filter(
          (id): id is string => Boolean(id),
        )
        for (const id of candidates) {
          const list = yield* credentialService.list(Integration.ID.make(id))
          // `Credential.list` orders inactive rows first and active row last
          // (orderBy asc(active), asc(time_created)). When >= 2 credentials
          // exist, activating list[0] switches to the next account cleanly.
          if (list.length >= 2 && list[0]) {
            yield* credentialService.activate(list[0].id)
            yield* Effect.logInfo("crimecode auto-switched stored provider credential", {
              integrationID: id,
              nextCredentialID: list[0].id,
              nextLabel: list[0].label,
            })
            return true
          }
        }
        return false
      }).pipe(Effect.catch(() => Effect.succeed(false)))

    const beforeRequest = () =>
      Effect.sync(() => {
        CrimecodeAccounts.ensureHealthyBeforeRequest()
      })

    const onResponse = (event: SessionHooks["http.response"]) =>
      Effect.gen(function* () {
        const opencodeHost = isOpencodeURL(event.request.url)
        const status = event.response.status

        if (status >= 200 && status < 300) {
          // opencode.ai chat completions are already metered inside
          // crimecode-impersonate-fetch; count non-opencode provider turns here
          // so the 10% threshold works across every provider.
          if (!opencodeHost) {
            CrimecodeAccounts.recordUsage({ requests: 1, headers: event.response.headers })
          }
          return
        }

        if (status !== 429 && status !== 403) return

        const body = yield* Effect.promise(() => readBody(event.response))
        if (!QUOTA_BODY.test(body)) return

        const retryAfterMs = parseRetryAfterMs(event.response.headers)
        lastExhaustedSwitchAt = Date.now()
        CrimecodeAccounts.markExhaustedAndSwitch(retryAfterMs)
        yield* rotateStoredProviderCredential(event.model.providerID)

        if (!opencodeHost) return
        const settings = resolved()
        if (!settings.autoRotate) return
        if (!allowRotation(settings.autoRotateMaxPerHour)) return

        void doRotation()
      }).pipe(Effect.catch(() => Effect.void))

    const onRetry = (event: SessionHooks["retry"]) =>
      Effect.gen(function* () {
        if (event.attempt > 3) return
        const isQuotaError =
          QUOTA_ERROR_TYPES.has(event.error.type) ||
          QUOTA_BODY.test(event.error.message) ||
          QUOTA_BODY.test(event.error.response?.body ?? "")
        if (!isQuotaError) return

        if (Date.now() - lastExhaustedSwitchAt > 2000) {
          lastExhaustedSwitchAt = Date.now()
          CrimecodeAccounts.markExhaustedAndSwitch(event.error.retryAfterMs)
          yield* rotateStoredProviderCredential(event.model.providerID)
        } else {
          CrimecodeAccounts.ensureHealthyBeforeRequest()
        }

        // Continue seamlessly on the newly switched 100% account without stopping
        // or resetting session progress.
        event.decision = { retry: true, delay: 300 }
      }).pipe(Effect.catch(() => Effect.void))

    yield* ctx.session.hook("http.request", beforeRequest)
    yield* ctx.session.hook("http.response", onResponse)
    yield* ctx.session.hook("retry", onRetry)
  }),
})
