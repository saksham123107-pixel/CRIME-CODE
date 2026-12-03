import { Database } from "@opencode/core/database/database"
import { CrimecodeAbliterated } from "@opencode/core/crimecode-abliterated"
import { rotateEgress } from "@opencode/core/crimecode-egress"
import { CrimecodeAccounts } from "@opencode/util/crimecode-accounts"
import { CrimecodeImpersonateFetch } from "@opencode/util/crimecode-impersonate-fetch"
import { resolved } from "@opencode/util/crimecode-settings"
import { sql } from "drizzle-orm"
import { Effect } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { mkdirSync, statSync } from "node:fs"
import { appendFile, mkdir } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

// CrimeCode account pool & reset routes.
//
// Pressing "Usage reset" or "Reset limits" creates a new account ID (User 2,
// User 3, ... up to 250 IDs) and switches to it WITHOUT deleting old accounts
// or wiping local sessions, projects, or messages.
//
// A destructive SQLite wipe runs ONLY when `?wipe=1` is explicitly supplied
// (e.g. `crimecode reset --deep`).

const PREFLIGHT_HEADERS = {
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-max-age": "86400",
}

const preflight = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest
  const origin = request.headers.origin
  return HttpServerResponse.empty({
    status: 204,
    headers: origin
      ? {
          ...PREFLIGHT_HEADERS,
          "access-control-allow-origin": origin,
          vary: "origin",
        }
      : PREFLIGHT_HEADERS,
  })
})

export const crimecodePreflight = preflight

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export const CrimecodeResetLayer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    yield* router.add("OPTIONS", "/_crimecode/export-sessions", preflight)
    yield* router.add("OPTIONS", "/_crimecode/reset-limits", preflight)
    yield* router.add("OPTIONS", "/_crimecode/accounts", preflight)
    yield* router.add("OPTIONS", "/_crimecode/free-route/retry", preflight)
    yield* router.add("OPTIONS", "/_crimecode/abliterated", preflight)
    yield* router.add("OPTIONS", "/_crimecode/abliterated/content", preflight)

    yield* router.add(
      "GET",
      "/_crimecode/accounts",
      Effect.sync(() =>
        HttpServerResponse.jsonUnsafe({
          ok: true,
          pool: CrimecodeAccounts.snapshot(),
          freeRoute: CrimecodeImpersonateFetch.freeRouteStatus(),
        }),
      ),
    )

    yield* router.add(
      "POST",
      "/_crimecode/accounts",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const parsed = yield* Effect.result(request.json)
        if (parsed._tag === "Failure" || !isRecord(parsed.success)) {
          return HttpServerResponse.jsonUnsafe({ ok: false, error: "JSON object required" }, { status: 400 })
        }
        const body = parsed.success
        const action = typeof body.action === "string" ? body.action : "create"

        if (action === "create") {
          const count = typeof body.count === "number" && Number.isFinite(body.count) ? Math.floor(body.count) : 1
          const label = typeof body.label === "string" ? body.label : undefined
          CrimecodeImpersonateFetch.clearFreeLimit()
          if (count > 1) {
            const batchResult = CrimecodeAccounts.createBatch(count, body.switch !== false)
            return HttpServerResponse.jsonUnsafe({
              ok: true,
              added: batchResult.added,
              pool: batchResult.snapshot,
              freeRoute: CrimecodeImpersonateFetch.freeRouteStatus(),
            })
          }
          const created = CrimecodeAccounts.createAndSwitch("manual_reset", label)
          if (resolved().autoRotate) {
            void rotateEgress().catch(() => undefined)
          }
          return HttpServerResponse.jsonUnsafe({
            ok: true,
            created: created.created,
            account: created.account,
            previous: created.previous,
            switchEvent: created.switchEvent,
            pool: CrimecodeAccounts.snapshot(),
            freeRoute: CrimecodeImpersonateFetch.freeRouteStatus(),
          })
        }

        if (action === "switch") {
          const id = typeof body.id === "string" ? body.id.trim() : ""
          if (!id) {
            return HttpServerResponse.jsonUnsafe({ ok: false, error: "account id is required" }, { status: 400 })
          }
          const switched = CrimecodeAccounts.switchTo(id)
          if (!switched) {
            return HttpServerResponse.jsonUnsafe({ ok: false, error: `account not found: ${id}` }, { status: 404 })
          }
          CrimecodeImpersonateFetch.clearFreeLimit()
          return HttpServerResponse.jsonUnsafe({
            ok: true,
            account: switched,
            pool: CrimecodeAccounts.snapshot(),
            freeRoute: CrimecodeImpersonateFetch.freeRouteStatus(),
          })
        }

        if (action === "threshold") {
          const raw = Number(body.thresholdPercent)
          if (!Number.isFinite(raw) || raw < 1 || raw > 50) {
            return HttpServerResponse.jsonUnsafe(
              { ok: false, error: "thresholdPercent must be between 1 and 50" },
              { status: 400 },
            )
          }
          CrimecodeAccounts.setSwitchThreshold(raw)
          return HttpServerResponse.jsonUnsafe({
            ok: true,
            pool: CrimecodeAccounts.snapshot(),
          })
        }

        return HttpServerResponse.jsonUnsafe({ ok: false, error: `unknown action: ${action}` }, { status: 400 })
      }),
    )

    yield* router.add(
      "GET",
      "/_crimecode/abliterated/content",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const url = new URL(request.url, "http://localhost")
        const model = CrimecodeAbliterated.modelRef(url.searchParams.get("provider"), url.searchParams.get("model"))
        return HttpServerResponse.jsonUnsafe({
          ok: true,
          enabled: CrimecodeAbliterated.enabled(),
          custom: CrimecodeAbliterated.custom(),
          selection: CrimecodeAbliterated.selection(),
          profiles: CrimecodeAbliterated.profiles(),
          active: CrimecodeAbliterated.activeProfile(model),
          content: CrimecodeAbliterated.content(model),
          default: CrimecodeAbliterated.DefaultContent,
          max: CrimecodeAbliterated.MaxContentLength,
        })
      }),
    )
    yield* router.add(
      "POST",
      "/_crimecode/abliterated/content",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const parsed = yield* Effect.result(request.json)
        if (parsed._tag === "Failure")
          return HttpServerResponse.jsonUnsafe({ ok: false, error: "invalid JSON body" }, { status: 400 })
        const body = parsed.success
        const input = isRecord(body) ? body : {}
        const profile = typeof input.profile === "string" ? input.profile : undefined
        const reset = input.reset === true
        const content = typeof input.content === "string" ? input.content : undefined
        if (Number(profile !== undefined) + Number(reset) + Number(content !== undefined) !== 1)
          return HttpServerResponse.jsonUnsafe(
            { ok: false, error: "exactly one of profile, content, or reset is required" },
            { status: 400 },
          )
        if (profile !== undefined && !CrimecodeAbliterated.hasProfile(profile))
          return HttpServerResponse.jsonUnsafe({ ok: false, error: `unknown profile: ${profile}` }, { status: 400 })
        if (content !== undefined && content.length > CrimecodeAbliterated.MaxContentLength)
          return HttpServerResponse.jsonUnsafe(
            { ok: false, error: `content exceeds ${CrimecodeAbliterated.MaxContentLength} characters` },
            { status: 413 },
          )
        const result = yield* Effect.result(
          Effect.try({
            try: () => {
              if (profile !== undefined) CrimecodeAbliterated.setProfile(profile)
              else if (reset) CrimecodeAbliterated.resetContent()
              else CrimecodeAbliterated.setContent(content ?? "")
            },
            catch: (cause) => cause,
          }),
        )
        if (result._tag === "Failure")
          return HttpServerResponse.jsonUnsafe(
            { ok: false, error: `could not write instructions: ${String(result.failure)}` },
            { status: 500 },
          )
        return HttpServerResponse.jsonUnsafe({
          ok: true,
          custom: CrimecodeAbliterated.custom(),
          selection: CrimecodeAbliterated.selection(),
          active: CrimecodeAbliterated.activeProfile(),
          length: CrimecodeAbliterated.content().length,
        })
      }),
    )
    yield* router.add(
      "GET",
      "/_crimecode/abliterated",
      Effect.gen(function* () {
        return HttpServerResponse.jsonUnsafe({
          ok: true,
          enabled: CrimecodeAbliterated.enabled(),
          selection: CrimecodeAbliterated.selection(),
          profiles: CrimecodeAbliterated.profiles(),
          active: CrimecodeAbliterated.activeProfile(),
        })
      }),
    )
    yield* router.add(
      "POST",
      "/_crimecode/abliterated",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const url = new URL(request.url, "http://localhost")
        const enabled = url.searchParams.get("enabled") === "1"
        const result = yield* Effect.result(
          Effect.try({
            try: () => CrimecodeAbliterated.setEnabled(enabled),
            catch: (cause) => cause,
          }),
        )
        if (result._tag === "Failure") {
          return HttpServerResponse.jsonUnsafe(
            { ok: false, error: `could not write setting: ${String(result.failure)}` },
            { status: 500 },
          )
        }
        return HttpServerResponse.jsonUnsafe({ ok: true, enabled })
      }),
    )
    yield* router.add(
      "GET",
      "/_crimecode/free-route",
      Effect.sync(() =>
        HttpServerResponse.jsonUnsafe({
          ok: true,
          freeRoute: CrimecodeImpersonateFetch.freeRouteStatus(),
          accounts: CrimecodeAccounts.summary(),
        }),
      ),
    )
    yield* router.add(
      "POST",
      "/_crimecode/free-route/retry",
      Effect.sync(() => {
        CrimecodeImpersonateFetch.clearFreeLimit()
        return HttpServerResponse.jsonUnsafe({ ok: true, freeRoute: CrimecodeImpersonateFetch.freeRouteStatus() })
      }),
    )
    yield* router.add(
      "POST",
      "/_crimecode/export-sessions",
      Effect.gen(function* () {
        const service = yield* Database.Service
        const backupsDir = resolveBackupsDir()
        try {
          mkdirSync(backupsDir, { recursive: true })
        } catch (e) {
          return HttpServerResponse.jsonUnsafe(
            { ok: false, error: `cannot create backup dir: ${(e as Error).message}` },
            { status: 500 },
          )
        }
        const stamp = new Date().toISOString().replace(/[:.]/g, "-")
        const dest = path.join(backupsDir, `sessions-${stamp}.db`)
        const escaped = dest.replace(/'/g, "''")
        const vacuum = yield* Effect.result(service.db.run(sql.raw(`VACUUM INTO '${escaped}'`)))
        if (vacuum._tag === "Failure") {
          const message = vacuum.failure instanceof Error ? vacuum.failure.message : String(vacuum.failure)
          return HttpServerResponse.jsonUnsafe({ ok: false, error: `vacuum failed: ${message}` }, { status: 500 })
        }
        let bytes = 0
        try {
          bytes = statSync(dest).size
        } catch {}
        return HttpServerResponse.jsonUnsafe({ ok: true, path: dest, bytes })
      }),
    )
    yield* router.add(
      "POST",
      "/_crimecode/reset-limits",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const url = new URL(request.url, "http://localhost")
        const mode = url.searchParams.get("mode")
        // Destructive SQLite wipe ONLY runs when explicitly requested via wipe=1
        // (or nuke-credentials=1). Pressing Usage reset / Reset limits in the UI
        // creates a new account ID and switches to it without deleting old
        // accounts, sessions, or projects.
        const wipeDatabase = url.searchParams.get("wipe") === "1" || url.searchParams.get("nuke-credentials") === "1"
        const nukeCredentials = url.searchParams.get("nuke-credentials") === "1"

        CrimecodeImpersonateFetch.clearFreeLimit()
        const switched = CrimecodeAccounts.createAndSwitch("manual_reset")
        diagWrite(
          `[reset] mode=${mode ?? "account"} wipe=${wipeDatabase} switched=${switched.previous.label}->${switched.account.label} total=${switched.totalAccounts}`,
        )

        if (!wipeDatabase) {
          // Rotate egress asynchronously in the background when enabled so the
          // UI updates instantly (<15ms) instead of blocking for 15-45 seconds.
          if (resolved().autoRotate) {
            void rotateEgress().catch(() => undefined)
          }
          return HttpServerResponse.jsonUnsafe({
            ok: true,
            mode: mode ?? "account",
            deep: false,
            kept_sessions: true,
            kept_credentials: true,
            created_account: switched.created,
            account: switched.account,
            previous_account: switched.previous,
            total_accounts: switched.totalAccounts,
            switch_message: switched.switchEvent.message,
            accounts: CrimecodeAccounts.summary(),
            fingerprint_rotated: true,
            fingerprint_client: switched.account.clientLabel,
            freeRoute: CrimecodeImpersonateFetch.freeRouteStatus(),
          })
        }

        const serviceResult = yield* Effect.result(Database.Service)
        if (serviceResult._tag === "Failure") {
          return HttpServerResponse.jsonUnsafe({
            ok: false,
            mode: mode || "wipe",
            error: `database unavailable: ${(serviceResult.failure as Error)?.message ?? String(serviceResult.failure)}`,
          })
        }
        const service = serviceResult.success

        const wipeTargets = [
          "session_part",
          "session_message",
          "session_inbox",
          "instruction_entry",
          "instruction_state",
          "instruction_blob",
          "permission",
          ...(nukeCredentials ? (["credential"] as const) : []),
          "event",
          "event_sequence",
          "kv",
          "session_v2",
          "project_directory",
          "project",
        ] as const
        const wipeSkipped: string[] = []
        const wipeFailed: { table: string; error: string }[] = []
        for (const table of wipeTargets) {
          const outcome = yield* Effect.result(service.db.run(sql.raw(`DELETE FROM ${table}`)))
          if (outcome._tag === "Success") continue
          const msg = outcome.failure instanceof Error ? outcome.failure.message : String(outcome.failure)
          if (/no such table/i.test(msg)) {
            wipeSkipped.push(table)
            continue
          }
          wipeFailed.push({ table, error: msg })
        }
        if (wipeFailed.length > 0) {
          diagWrite(`[reset] wipe FAILED: ${wipeFailed.map((f) => `${f.table}=${f.error}`).join("; ")}`)
          return HttpServerResponse.jsonUnsafe(
            {
              ok: false,
              mode: "wipe",
              error: `wipe failed on ${wipeFailed.length} table(s): ${wipeFailed
                .map((f) => `${f.table}: ${f.error}`)
                .join("; ")}`,
              wipe_skipped: wipeSkipped,
              wipe_failed: wipeFailed,
              account: switched.account,
            },
            { status: 500 },
          )
        }

        yield* Effect.result(service.db.run(sql.raw(`PRAGMA wal_checkpoint(TRUNCATE)`)))
        const egress = yield* Effect.promise(() => rotateEgress())
        diagWrite(`[reset] wipe done egress=${egress.mode}/${egress.status}`)

        return HttpServerResponse.jsonUnsafe({
          ok: true,
          mode: "wipe",
          deep: true,
          kept_credentials: !nukeCredentials,
          wipe_skipped: wipeSkipped,
          wipe_failed: [],
          created_account: switched.created,
          account: switched.account,
          previous_account: switched.previous,
          total_accounts: switched.totalAccounts,
          switch_message: switched.switchEvent.message,
          accounts: CrimecodeAccounts.summary(),
          fingerprint_rotated: true,
          fingerprint_client: switched.account.clientLabel,
          warp: egress,
          egress,
          freeRoute: CrimecodeImpersonateFetch.freeRouteStatus(),
        })
      }).pipe(
        Effect.catchCause((cause) => {
          console.error("[crimecode-reset] uncaught in handler:", cause)
          const pretty =
            typeof cause === "object" && cause !== null && "toString" in cause
              ? (cause as { toString(): string }).toString()
              : String(cause)
          return Effect.succeed(
            HttpServerResponse.jsonUnsafe({
              ok: false,
              handler_error: pretty.slice(0, 512),
              error: "reset failed before completion — see server log",
            }),
          )
        }),
      ),
    )
  }),
)

function resolveBackupsDir(): string {
  const data = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share")
  return path.join(data, "opencode", "session-backups")
}

function resetDiagPath(): string {
  const data = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share")
  return path.join(data, "opencode", "log", "crimecode-diag.log")
}

function diagWrite(line: string): void {
  if (process.env.CRIMECODE_DIAG !== "1") return
  const p = resetDiagPath()
  void mkdir(path.dirname(p), { recursive: true })
    .then(() => appendFile(p, `${new Date().toISOString()} ${line}\n`, "utf8"))
    .catch(() => undefined)
}
