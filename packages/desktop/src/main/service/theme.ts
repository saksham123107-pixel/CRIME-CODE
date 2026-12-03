import { app, ipcMain } from "electron"
import fs from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

let cachedTheme: string | null | undefined

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function themeFilePath(): string {
  const stateHome = process.env.XDG_STATE_HOME ?? path.join(app.getPath("userData"), "xdg", "state")

  return path.join(stateHome, "opencode", "theme.json")
}

export function readSavedThemeSync(): string | null {
  if (cachedTheme !== undefined) return cachedTheme

  try {
    const file = themeFilePath()

    if (!fs.existsSync(file)) {
      cachedTheme = null

      return null
    }

    const raw = fs.readFileSync(file, "utf8").trim()

    if (!raw) {
      cachedTheme = null

      return null
    }

    const parsed: unknown = JSON.parse(raw)

    if (typeof parsed === "string") {
      cachedTheme = parsed

      return parsed
    }

    if (isPlainRecord(parsed) && typeof parsed.theme === "string") {
      cachedTheme = parsed.theme

      return parsed.theme
    }
  } catch {
    /* ignore read failure */
  }

  cachedTheme = null

  return null
}

export function registerThemeHandlers(): void {
  ipcMain.removeHandler("crimecode:theme-get")
  ipcMain.handle("crimecode:theme-get", async () => readSavedThemeSync())

  ipcMain.removeHandler("crimecode:theme-set")
  ipcMain.handle("crimecode:theme-set", async (_, id: string) => {
    cachedTheme = id

    try {
      const file = themeFilePath()
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, JSON.stringify({ theme: id }, null, 2), "utf8")

      return { ok: true }
    } catch {
      return { ok: false }
    }
  })

  ipcMain.removeHandler("crimecode:backdrop-luminance")
  ipcMain.handle("crimecode:backdrop-luminance", async () => null)
}
