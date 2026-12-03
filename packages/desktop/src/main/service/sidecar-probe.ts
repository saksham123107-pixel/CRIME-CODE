import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { app } from "electron"
import type { Endpoint } from "@opencode/client/service"
import { CHANNEL } from "../constants"

// Starts discovering — and if absent, pre-spawning — the bundled CLI service immediately at main
// entry, in parallel with Chromium's GPU/window init and renderer asset load. That cuts 1–3 seconds
// off cold launch and reuses an already-running CrimeCode CLI service in <10 ms.
let probe: Promise<Endpoint | undefined> | undefined

export function startSidecarProbe() {
  if (probe || !app.isPackaged) return
  const version = CHANNEL === "beta" ? undefined : bundledVersion()

  if (version === "") return
  const cliExe = path.join(
    process.resourcesPath,
    process.platform === "win32" ? "opencode-cli.exe" : "opencode-cli",
  )
  const state = process.env.XDG_STATE_HOME ?? path.join(app.getPath("userData"), "xdg", "state")
  const directory = path.join(state, "opencode")
  const file = path.join(directory, CHANNEL === "local" ? "service-local.json" : "service.json")

  probe = import("@opencode/client/service")
    .then(async ({ Service }) => {
      const existing = await Service.discover({ version, directory }).catch(() => undefined)
      if (existing) return existing
      if (!existsSync(cliExe)) return undefined
      return await Service.ensure({
        file,
        directory,
        version,
        env: {
          XDG_STATE_HOME: state,
          OPENCODE_CLIENT: "desktop",
          OPENCODE_EXPERIMENTAL_FILEWATCHER: "false",
          OPENCODE_EXPERIMENTAL_ICON_DISCOVERY: "false",
          NO_PROXY: "127.0.0.1,localhost,::1",
          no_proxy: "127.0.0.1,localhost,::1",
        },
        command: [cliExe, "serve", "--service", "--hostname", "127.0.0.1", "--port", String(0x0c0d)],
      }).catch(() => undefined)
    })
    .catch(() => undefined)
}

/** The probe's result, once: a later connect must not adopt a service that may have exited since boot. */
export function takeSidecarProbe() {
  const result = probe ?? Promise.resolve(undefined)
  probe = undefined

  return result
}

function bundledVersion() {
  try {
    return readFileSync(path.join(process.resourcesPath, "opencode-cli.version"), "utf8").trim()
  } catch {
    return ""
  }
}
