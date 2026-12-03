// packages/cli/src/commands/handlers/discord.ts
import { Service } from "@opencode/client/effect/service"
import { CrimecodeDiscordAuth } from "@opencode/util/crimecode-discord-auth"
import { Effect } from "effect"
import { EOL } from "node:os"
import pc from "picocolors"
import { Commands } from "../commands"
import { Runtime } from "../../framework/runtime"
import { runInteractiveDiscordLogin } from "../../services/discord-gate"
import { ServerConnection } from "../../services/server-connection"

function printStatusHuman() {
  const st = CrimecodeDiscordAuth.status()
  if (!st.enabled) {
    process.stdout.write(`${pc.yellow("●")} Discord gate disabled via environment${EOL}`)
    return
  }

  if (st.authorized && st.user) {
    const expires = st.expiresAt ? new Date(st.expiresAt).toLocaleString() : "unknown"
    process.stdout.write(
      [
        `${pc.green("●")} ${pc.bold("CrimeCode Discord Access: VERIFIED")}`,
        `  Account:       @${st.user.username}${st.user.globalName ? ` (${st.user.globalName})` : ""} [${st.user.id}]`,
        `  Server ID:     ${st.guildId}${st.guildName ? ` (${st.guildName})` : ""}`,
        `  Required Role: ${st.requiredRoleId}`,
        `  Expires:       ${expires}`,
      ].join(EOL) + EOL,
    )
    return
  }

  const stateLabel =
    st.error === "not_in_server"
      ? pc.red("LOCKED (not_in_server)")
      : st.error === "missing_role"
        ? pc.red("LOCKED (missing_role)")
        : pc.yellow("LOCKED (unauthenticated)")

  process.stdout.write(
    [
      `${pc.red("●")} ${pc.bold("CrimeCode Discord Access:")} ${stateLabel}`,
      `  Server ID:     ${st.guildId}${st.guildName ? ` (${st.guildName})` : ""}`,
      `  Required Role: ${st.requiredRoleId}`,
      ...(st.inviteUrl ? [`  Invite URL:    ${st.inviteUrl}`] : []),
      `  Run ${pc.cyan("crimecode discord login")} to verify with Discord.`,
    ].join(EOL) + EOL,
  )
}

export const defaultHandler = Runtime.handler(Commands.commands.discord, () =>
  Effect.gen(function* () {
    if (!CrimecodeDiscordAuth.isAuthorized() && process.stdin.isTTY && process.stdout.isTTY) {
      yield* runInteractiveDiscordLogin({ headerTitle: "CrimeCode · Discord Access Verification" })
      return
    }
    printStatusHuman()
  }),
)

export const statusHandler = Runtime.handler(Commands.commands.discord.commands.status, (input) =>
  Effect.sync(() => {
    const st = CrimecodeDiscordAuth.status()
    if (input.json) {
      process.stdout.write(JSON.stringify(st, null, 2) + EOL)
      if (!st.authorized) process.exitCode = 1
      return
    }
    printStatusHuman()
    if (!st.authorized) process.exitCode = 1
  }),
)

export const loginHandler = Runtime.handler(Commands.commands.discord.commands.login, (input) =>
  Effect.gen(function* () {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      const started = yield* Effect.result(Effect.promise(() => CrimecodeDiscordAuth.startLoginFlow()))
      const url = started._tag === "Success" ? started.success.loginUrl : CrimecodeDiscordAuth.buildLoginUrl()
      process.stderr.write(`Interactive terminal required. Open this URL to authorize:${EOL}${url}${EOL}`)
      process.exitCode = 1
      return
    }
    yield* runInteractiveDiscordLogin({
      force: input.force,
      headerTitle: "CrimeCode · Discord Login",
    })
  }),
)

export const logoutHandler = Runtime.handler(Commands.commands.discord.commands.logout, () =>
  Effect.gen(function* () {
    CrimecodeDiscordAuth.logout()
    // Best-effort notify any already-running background server to flush its in-memory session immediately.
    yield* ServerConnection.resolve({ autostart: false }).pipe(
      Effect.flatMap((srv) =>
        srv
          ? Effect.tryPromise(() =>
              fetch(new URL("/_crimecode/discord-auth/logout", srv.endpoint.url), {
                method: "POST",
                headers: Service.headers(srv.endpoint),
                signal: AbortSignal.timeout(2_500),
              }),
            )
          : Effect.void,
      ),
      Effect.ignore,
    )
    process.stdout.write(`${pc.green("✓")} Signed out of Discord. CrimeCode CLI & GUI are now locked.${EOL}`)
  }),
)

export default defaultHandler
