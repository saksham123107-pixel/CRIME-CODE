import { Service } from "@opencode/client/effect/service"
import { Effect } from "effect"
import { EOL } from "node:os"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { ServerConnection } from "../../services/server-connection"
import { errorMessage } from "../../util/error"

type ResetResponse = {
  readonly ok?: boolean
  readonly error?: string
  readonly [key: string]: unknown
}

const handler = Effect.fn("cli.reset")(function* (input: Runtime.Input<typeof Commands.commands.reset>) {
  const server = yield* ServerConnection.resolve()
  const url = new URL("/_crimecode/reset-limits", server.endpoint.url)
  // A bare POST creates & switches to a new account ID (100% available) while
  // keeping all previous accounts and sessions. `--deep` explicitly wipes DB sessions.
  if (input.deep || input.nukeCredentials) {
    url.searchParams.set("mode", "wipe")
    url.searchParams.set("deep", "1")
    url.searchParams.set("wipe", "1")
  }
  if (input.nukeCredentials) url.searchParams.set("nuke-credentials", "1")

  const response = yield* Effect.tryPromise({
    try: () =>
      fetch(url, {
        method: "POST",
        headers: Service.headers(server.endpoint),
        signal: AbortSignal.timeout(input.deep || input.nukeCredentials ? 180_000 : 30_000),
      }),
    catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
  })
  const text = yield* Effect.promise(() => response.text())
  const body = parseBody(text)
  // The reset route reports failures in the body even when the HTTP status is 200.
  if (!response.ok || (typeof body === "object" && body !== null && (body as ResetResponse).ok === false)) {
    process.exitCode = 1
  }
  process.stdout.write(JSON.stringify(body, null, 2) + EOL)
})

export default Runtime.handler(Commands.commands.reset, (input) =>
  handler(input).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        process.stderr.write(errorMessage(error) + EOL)
        process.exitCode = 1
      }),
    ),
  ),
)

function parseBody(text: string): unknown {
  if (text.length === 0) return { ok: true }
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed
  } catch {
    return { ok: false, error: text }
  }
}
