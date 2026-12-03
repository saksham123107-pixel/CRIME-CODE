export * as CrimecodeDiscordGuardPlugin from "./crimecode-discord-guard.js"

import { define } from "@opencode/plugin/effect/plugin"
import { CrimecodeDiscordAuth } from "@opencode/util/crimecode-discord-auth"
import { Effect } from "effect"

// Backend guard before message entry: blocks prompt execution until the user has
// passed both Discord checks (1: member of DISCORD_GUILD_ID, 2: holds DISCORD_REQUIRED_ROLE_ID).
export const Plugin = define({
  id: "crimecode.discord-guard",
  effect: Effect.fn("CrimecodeDiscordGuardPlugin")(function* (ctx) {
    yield* ctx.session.hook("prompt", () =>
      Effect.gen(function* () {
        if (CrimecodeDiscordAuth.isAuthorized()) return
        const st = CrimecodeDiscordAuth.status()
        if (st.error === "not_in_server") {
          return yield* Effect.die(
            new Error("Discord verification failed (not_in_server): Join the CrimeCode Discord server first."),
          )
        }
        if (st.error === "missing_role") {
          return yield* Effect.die(
            new Error(
              "Discord verification failed (missing_role): You must hold the required role in the CrimeCode Discord server.",
            ),
          )
        }
        return yield* Effect.die(
          new Error(
            "Discord verification required: Sign in with Discord in CrimeCode (or run http://localhost:3000/auth/login) before sending messages.",
          ),
        )
      }),
    )
  }),
})
