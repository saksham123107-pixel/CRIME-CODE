import { CrimecodeAbliterated } from "@opencode/core/crimecode-abliterated"
import { ensureEgress } from "@opencode/core/crimecode-egress"
import { CrimecodeAccounts } from "@opencode/util/crimecode-accounts"
import { inspect } from "@opencode/util/crimecode-dependencies"
import { CrimecodeDiscordAuth } from "@opencode/util/crimecode-discord-auth"
import { CrimecodeImpersonateFetch } from "@opencode/util/crimecode-impersonate-fetch"
import { filePath, type Patch, resolved, set, sources } from "@opencode/util/crimecode-settings"
import { Effect } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { crimecodePreflight } from "./crimecode-reset"

function payload(model?: CrimecodeAbliterated.ModelRef, refreshDeps = false) {
  const report = inspect(refreshDeps)
  return {
    ok: true,
    settings: resolved(),
    sources: sources(),
    settingsPath: filePath(),
    autoJb: {
      enabled: CrimecodeAbliterated.enabled(),
      custom: CrimecodeAbliterated.custom(),
      selection: CrimecodeAbliterated.selection(),
      profiles: CrimecodeAbliterated.profiles(),
      active: CrimecodeAbliterated.activeProfile(model),
      length: CrimecodeAbliterated.content(model).length,
      defaultLength: CrimecodeAbliterated.DefaultContent.length,
      max: CrimecodeAbliterated.MaxContentLength,
    },
    dependencies: report.dependencies,
    proxy: report.proxy,
    missing: report.missing,
    freeRoute: CrimecodeImpersonateFetch.freeRouteStatus(),
    accounts: CrimecodeAccounts.summary(),
    discord: CrimecodeDiscordAuth.status(),
  }
}

function queryModel(url: URL) {
  return CrimecodeAbliterated.modelRef(url.searchParams.get("provider"), url.searchParams.get("model"))
}

export const CrimecodeSettingsLayer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    yield* router.add("OPTIONS", "/_crimecode/settings", crimecodePreflight)
    yield* router.add(
      "GET",
      "/_crimecode/settings",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const url = new URL(request.url, "http://localhost")
        const refreshDeps = url.searchParams.get("refresh") === "1"
        return HttpServerResponse.jsonUnsafe(payload(queryModel(url), refreshDeps))
      }),
    )
    yield* router.add(
      "POST",
      "/_crimecode/settings",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const parsed = yield* Effect.result(request.json)
        if (parsed._tag === "Failure")
          return HttpServerResponse.jsonUnsafe({ ok: false, error: "invalid JSON body" }, { status: 400 })

        const body = parsed.success
        if (body === null || typeof body !== "object" || Array.isArray(body))
          return HttpServerResponse.jsonUnsafe({ ok: false, error: "JSON object required" }, { status: 400 })

        const input = body as Record<string, unknown>
        const patch: Patch = {}
        for (const key of ["autoRotate", "freeFallback", "forceTor"] as const) {
          if (!(key in input)) continue
          if (typeof input[key] !== "boolean")
            return HttpServerResponse.jsonUnsafe({ ok: false, error: `${key} must be a boolean` }, { status: 400 })
          patch[key] = input[key]
        }
        if ("autoRotateMaxPerHour" in input) {
          if (typeof input.autoRotateMaxPerHour !== "number" || !Number.isFinite(input.autoRotateMaxPerHour))
            return HttpServerResponse.jsonUnsafe(
              { ok: false, error: "autoRotateMaxPerHour must be a number" },
              { status: 400 },
            )
          patch.autoRotateMaxPerHour = input.autoRotateMaxPerHour
        }
        if ("egress" in input) {
          if (input.egress !== "warp" && input.egress !== "tor")
            return HttpServerResponse.jsonUnsafe({ ok: false, error: "egress must be warp or tor" }, { status: 400 })
          patch.egress = input.egress
        }
        if (Object.keys(patch).length === 0)
          return HttpServerResponse.jsonUnsafe({ ok: false, error: "no settings supplied" }, { status: 400 })

        const result = yield* Effect.result(
          Effect.try({
            try: () => set(patch),
            catch: (cause) => cause,
          }),
        )
        if (result._tag === "Failure")
          return HttpServerResponse.jsonUnsafe(
            { ok: false, error: `could not write settings: ${String(result.failure)}` },
            { status: 500 },
          )

        if (patch.egress !== undefined)
          void ensureEgress().catch((error: unknown) => {
            console.warn(`[crimecode-settings] egress apply failed: ${String(error)}`)
          })

        return HttpServerResponse.jsonUnsafe(payload())
      }),
    )
  }),
)
