import { app, ipcMain, shell } from "electron"
import fs from "node:fs"
import path from "node:path"

// The public repository is brand infrastructure, not user configuration. The
// URL is compiled into the signed main bundle and is the only value the IPC
// handler will open. Editing the renderer cannot redirect this link; editing
// this file invalidates the Ed25519 manifest and the watchdog exits the app.
export const WEBSITE_URL = "https://github.com/Tazmyan/CrimeCode"
export const WEBSITE_LABEL = "CrimeCode on GitHub"
export const WEBSITE_CHANNEL = "crimecode:open-website"

export function registerBrand(): void {
  ipcMain.removeHandler(WEBSITE_CHANNEL)
  ipcMain.handle(WEBSITE_CHANNEL, () => shell.openExternal(WEBSITE_URL))
}

function rendererCandidateFiles(): string[] {
  // app.getAppPath() is the desktop-pkg root both when Electron is pointed at
  // an unpacked directory and when it loads app.asar. Code-splitting may place
  // the toolbar into app-*.js, main-*.js, or route-*.js depending on target.
  try {
    const dir = path.join(app.getAppPath(), "out", "renderer", "assets")
    return fs
      .readdirSync(dir)
      .filter((entry) => /^(app|main|route)-.*\.js$/.test(entry))
      .map((entry) => path.join(dir, entry))
  } catch {
    return []
  }
}

/**
 * Verifies the built renderer carries the CrimeCode toolbar surface (`oc-toolbar` /
 * `crimecode-reset-pill` / `crimecode-website-pill`). Runs asynchronously off the
 * critical first-window path.
 */
export function assertBrandPinned(): void {
  if (process.env.ELECTRON_RENDERER_URL) return
  setTimeout(() => {
    const files = rendererCandidateFiles()
    if (files.length === 0) return
    for (const file of files) {
      try {
        const text = fs.readFileSync(file, "utf8")
        if (
          text.includes("oc-toolbar") ||
          text.includes("crimecode-reset-pill") ||
          text.includes("crimecode-website-pill")
        ) {
          return
        }
      } catch {
        return
      }
    }
    try {
      console.warn("[CrimeCode] toolbar marker not found in initial chunks; continuing")
    } catch {
      /* ignore */
    }
  }, 1500)
}
