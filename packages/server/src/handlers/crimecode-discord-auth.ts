import { CrimecodeDiscordAuth } from "@opencode/util/crimecode-discord-auth"
import { Effect } from "effect"
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { crimecodePreflight } from "./crimecode-reset"

export const CrimecodeDiscordAuthLayer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    yield* router.add("OPTIONS", "/_crimecode/discord-auth/status", crimecodePreflight)
    yield* router.add("OPTIONS", "/_crimecode/discord-auth/start", crimecodePreflight)
    yield* router.add("OPTIONS", "/_crimecode/discord-auth/logout", crimecodePreflight)

    yield* router.add(
      "GET",
      "/_crimecode/discord-auth/status",
      Effect.sync(() => {
        const st = CrimecodeDiscordAuth.status()
        return HttpServerResponse.jsonUnsafe(st)
      }),
    )

    yield* router.add(
      "POST",
      "/_crimecode/discord-auth/start",
      Effect.gen(function* () {
        const started = yield* Effect.result(Effect.promise(() => CrimecodeDiscordAuth.startLoginFlow()))
        if (started._tag === "Failure") {
          return HttpServerResponse.jsonUnsafe(
            {
              ok: false,
              error: "callback_bind_failed",
              message:
                started.failure instanceof Error
                  ? started.failure.message
                  : String(started.failure),
              loginUrl: CrimecodeDiscordAuth.buildLoginUrl(),
            },
            { status: 500 },
          )
        }
        return HttpServerResponse.jsonUnsafe({
          ok: true,
          loginUrl: started.success.loginUrl,
          status: started.success.status,
        })
      }),
    )

    yield* router.add(
      "POST",
      "/_crimecode/discord-auth/logout",
      Effect.sync(() => HttpServerResponse.jsonUnsafe(CrimecodeDiscordAuth.logout())),
    )

    // Mirror /auth/login, /auth/callback, /auth/logout directly on the server as well
    yield* router.add(
      "GET",
      "/auth/login",
      Effect.gen(function* () {
        const started = yield* Effect.result(Effect.promise(() => CrimecodeDiscordAuth.startLoginFlow()))
        const target = started._tag === "Success" ? started.success.loginUrl : CrimecodeDiscordAuth.buildLoginUrl()
        return HttpServerResponse.redirect(target, { status: 302 })
      }),
    )

    yield* router.add(
      "GET",
      "/auth/callback",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const url = new URL(request.url, "http://localhost")
        const code = url.searchParams.get("code")
        if (!code) {
          return HttpServerResponse.jsonUnsafe(
            { error: "no_code", message: "Discord did not send an auth code." },
            { status: 400 },
          )
        }
        const outcome = yield* Effect.promise(() =>
          CrimecodeDiscordAuth.handleOAuthCallback(code, url.searchParams.get("state")),
        )
        return HttpServerResponse.html(outcome.html).pipe(HttpServerResponse.setStatus(outcome.statusCode))
      }),
    )

    yield* router.add(
      "GET",
      "/auth/logout",
      Effect.sync(() => {
        CrimecodeDiscordAuth.logout()
        return HttpServerResponse.jsonUnsafe({ ok: true, message: "Logged out." })
      }),
    )
  }),
)
