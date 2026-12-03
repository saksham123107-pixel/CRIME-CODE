// packages/cli/src/services/discord-gate.ts
import { cancel, intro, isCancel, log, outro, select } from "@clack/prompts"
import { CrimecodeDiscordAuth, type DiscordAuthStatus } from "@opencode/util/crimecode-discord-auth"
import { Effect } from "effect"
import { EOL } from "node:os"
import pc from "picocolors"
import { openUrl } from "../ui/prompt"

function formatChecklist(st: DiscordAuthStatus): string {
  const step1 =
    st.error === "not_in_server"
      ? pc.red("NOT IN SERVER ✗")
      : st.authorized || st.error === "missing_role"
        ? pc.green("PASSED ✓")
        : pc.dim("REQUIRED")

  const step2 = st.authorized
    ? pc.green("PASSED ✓")
    : st.error === "missing_role"
      ? pc.red("MISSING ROLE ✗")
      : pc.dim("REQUIRED")

  const serverTitle = st.guildName ? `${st.guildName} (${st.guildId})` : st.guildId
  return [
    `${pc.bold("1.")} Member of Discord Server ${pc.dim(`[${serverTitle}]`)}  ${step1}`,
    `${pc.bold("2.")} Verified Access Role     ${pc.dim(`[${st.requiredRoleId}]`)}  ${step2}`,
  ].join(EOL)
}

export const runInteractiveDiscordLogin = Effect.fn("cli.discord.login")(function* (options?: {
  readonly force?: boolean
  readonly headerTitle?: string
}): Effect.fn.Return<boolean> {
  if (!options?.force && CrimecodeDiscordAuth.isAuthorized()) {
    return true
  }

  intro(pc.bgBlack(pc.white(pc.bold(` ${options?.headerTitle ?? "CrimeCode · Discord Access Verification"} `))))

  const initial = CrimecodeDiscordAuth.status()
  log.message(
    [
      "Verify your Discord account to unlock CrimeCode CLI & IDE.",
      "",
      formatChecklist(initial),
    ].join(EOL),
  )

  while (true) {
    const flowStartedAt = Date.now()
    let loginUrl = CrimecodeDiscordAuth.buildLoginUrl()

    const started = yield* Effect.result(Effect.promise(() => CrimecodeDiscordAuth.startLoginFlow()))
    if (started._tag === "Success") {
      loginUrl = started.success.loginUrl
    } else {
      const msg = started.failure instanceof Error ? started.failure.message : String(started.failure)
      if (!msg.includes("EADDRINUSE")) {
        log.error(`Could not bind local OAuth callback (${msg}). Ensure port 3000 is free and try again.`)
        outro(pc.red("Verification aborted"))
        process.exitCode = 1
        return false
      }
      log.warn("Another CrimeCode window is already listening on localhost:3000 — sharing its login callback.")
    }

    log.info(`Authorize in your browser:${EOL}${pc.cyan(pc.underline(loginUrl))}`)
    if (initial.inviteUrl) {
      log.info(`Official Discord Server Invite: ${pc.cyan(pc.underline(initial.inviteUrl))}`)
    }
    yield* openUrl(loginUrl)
    log.step("Waiting for Discord authorization in your browser... (Press Ctrl+C to cancel)")

    let settled: DiscordAuthStatus | undefined
    const deadline = Date.now() + 5 * 60 * 1000

    while (Date.now() < deadline) {
      yield* Effect.sleep(350)
      const current = CrimecodeDiscordAuth.status()
      if (current.authorized) {
        settled = current
        break
      }
      if ((current.lastAttemptAt ?? 0) >= flowStartedAt && !current.authorized) {
        settled = current
        break
      }
    }

    if (!settled) {
      log.warn("Discord login timed out after 5 minutes.")
    } else if (settled.authorized) {
      const handle = settled.user ? `@${settled.user.username}` : "Discord user"
      log.success(`Verified ${pc.bold(handle)} — server membership and role confirmed.`)
      outro(pc.green("CrimeCode CLI unlocked"))
      return true
    } else {
      log.message(formatChecklist(settled))
      if (settled.error === "not_in_server") {
        log.error(settled.message ?? "You must join the official CrimeCode Discord server first.")
      } else if (settled.error === "missing_role") {
        log.error(settled.message ?? "You are in the server, but you do not hold the required access role yet.")
      } else {
        log.error(settled.message ?? "Discord verification did not complete.")
      }
    }

    const latest = CrimecodeDiscordAuth.status()
    const action = yield* Effect.promise(() =>
      select({
        message: "How would you like to proceed?",
        options: [
          {
            value: "retry",
            label: "Verify again with Discord",
            hint: "Opens Discord OAuth2 in your browser",
          },
          ...(latest.inviteUrl
            ? [
                {
                  value: "invite",
                  label: "Open Official Discord Server Invite",
                  hint: latest.inviteUrl,
                },
              ]
            : []),
          {
            value: "exit",
            label: "Exit CrimeCode",
          },
        ],
      }),
    )

    if (isCancel(action) || action === "exit") {
      cancel("Discord verification required to use CrimeCode.")
      process.exitCode = isCancel(action) ? 130 : 1
      return false
    }

    if (action === "invite" && latest.inviteUrl) {
      yield* openUrl(latest.inviteUrl)
      log.info(`Opened server invite: ${pc.cyan(latest.inviteUrl)}`)
    }
  }
})

export const ensureCliDiscordVerified = Effect.fn("cli.discord.ensure")(function* (): Effect.fn.Return<boolean> {
  if (CrimecodeDiscordAuth.isAuthorized()) {
    return true
  }

  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    const st = CrimecodeDiscordAuth.status()
    const reason =
      st.error === "not_in_server"
        ? "not_in_server (join the CrimeCode Discord server first)"
        : st.error === "missing_role"
          ? "missing_role (required role missing in the CrimeCode Discord server)"
          : "unauthenticated"
    process.stderr.write(
      `CrimeCode Discord verification required [${reason}].${EOL}` +
        `Run 'crimecode discord login' in an interactive terminal to verify your Discord server membership and role.${EOL}`,
    )
    process.exitCode = 1
    return false
  }

  return yield* runInteractiveDiscordLogin({
    headerTitle: "CrimeCode · Discord Access Verification",
  }).pipe(
    Effect.onInterrupt(() =>
      Effect.sync(() => {
        cancel("Cancelled")
        process.exitCode = 130
      }),
    ),
  )
})
