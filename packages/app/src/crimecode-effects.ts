export const ANIMATED_THEMES = ["frost", "obsidian", "phosphor", "porcelain", "prism", "vapor"]
export const CURSORS = ["theme", "off", "glow", "ring", "trail"] as const
export type CursorEffect = (typeof CURSORS)[number]
export type EffectsPreference = { motion: boolean; cursor: CursorEffect }

// Exported so sibling components (theme-fab) can scope their own storage
// listeners to this key without duplicating the string.
export const EFFECTS_STORAGE_KEY = "crimecode:effects:v2"
const KEY = EFFECTS_STORAGE_KEY

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isCursorEffect(value: unknown): value is CursorEffect {
  return (
    typeof value === "string" &&
    (value === "theme" || value === "off" || value === "glow" || value === "ring" || value === "trail")
  )
}

export function readEffects(): EffectsPreference {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null")

    if (!isPlainRecord(parsed)) return { motion: true, cursor: "theme" }

    return {
      motion: parsed.motion !== false,
      cursor: isCursorEffect(parsed.cursor) ? parsed.cursor : "theme",
    }
  } catch {
    return { motion: true, cursor: "theme" }
  }
}

export function saveEffects(value: EffectsPreference) {
  try {
    localStorage.setItem(KEY, JSON.stringify(value))
  } catch {
    /* Session selection still works. */
  }
  window.dispatchEvent(new CustomEvent("crimecode:effects-changed", { detail: value }))
}

// One owned runtime. Attaches pointermove ONLY when an active cursor effect is
// enabled (zero listener overhead on static themes), coalesces updates into a
// single requestAnimationFrame per vsync, and positions via GPU transform
// translate3d rather than layout-invalidating left/top writes.
export function installEffects() {
  const root = document.documentElement
  const reduced = matchMedia("(prefers-reduced-motion: reduce)")
  const fine = matchMedia("(hover: hover) and (pointer: fine)")
  const lowPower = (navigator.hardwareConcurrency ?? 8) <= 4
  let preference = readEffects()
  let marker: HTMLDivElement | undefined
  let cursor: CursorEffect = "off"
  let pointerBound = false
  let rafId = 0
  let latestX = 0
  let latestY = 0
  let latestTime = 0
  let latestTarget: Element | null = null
  let lastTrail = 0
  const trails = new Set<HTMLElement>()
  const timers = new Set<ReturnType<typeof setTimeout>>()

  const clear = () => {
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = 0
    }
    marker?.remove()
    marker = undefined
    trails.forEach((node) => node.remove())
    trails.clear()
    timers.forEach(clearTimeout)
    timers.clear()
  }

  const paintCursor = () => {
    rafId = 0

    if (cursor === "off") return
    const host = latestTarget?.closest("dialog[open]") ?? document.body

    if (!marker) {
      marker = document.createElement("div")
      marker.className = `oc-cursor oc-cursor-${cursor}`
      marker.setAttribute("aria-hidden", "true")
    }

    if (marker.parentElement !== host) host.appendChild(marker)
    marker.style.transform = `translate3d(${latestX}px, ${latestY}px, 0) translate(-50%, -50%)`
    marker.toggleAttribute("data-hot", Boolean(latestTarget?.closest("button,a,input,select,textarea,[role=button]")))

    if (cursor !== "trail" || latestTime - lastTrail < 45 || trails.size >= 10) return
    lastTrail = latestTime
    const dot = document.createElement("i")
    dot.className = "oc-cursor-spark"
    dot.setAttribute("aria-hidden", "true")
    dot.style.transform = `translate3d(${latestX}px, ${latestY}px, 0) translate(-50%, -50%)`
    host.appendChild(dot)
    trails.add(dot)
    const timer = setTimeout(() => {
      dot.remove()
      trails.delete(dot)
      timers.delete(timer)
    }, 420)
    timers.add(timer)
  }

  const move = (event: PointerEvent) => {
    if (cursor === "off" || event.pointerType === "touch") return
    latestX = event.clientX
    latestY = event.clientY
    latestTime = event.timeStamp
    latestTarget = event.target instanceof Element ? event.target : null

    if (!rafId) rafId = requestAnimationFrame(paintCursor)
  }

  const leave = (event: PointerEvent) => {
    if (!event.relatedTarget) clear()
  }

  const syncPointerListeners = (wantActive: boolean) => {
    if (wantActive && !pointerBound) {
      window.addEventListener("pointermove", move, { passive: true })
      window.addEventListener("pointerout", leave)
      pointerBound = true

      return
    }

    if (!wantActive && pointerBound) {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerout", leave)
      pointerBound = false
    }
  }

  const refresh = () => {
    clear()
    const id = root.dataset.crimecodeTheme ?? "aurora"
    const animated = ANIMATED_THEMES.includes(id)
    const active = !document.hidden && document.hasFocus()
    root.toggleAttribute(
      "data-oc-motion",
      preference.motion && animated && !reduced.matches && active && !lowPower,
    )
    root.toggleAttribute("data-oc-reduced-motion", reduced.matches)
    cursor =
      preference.cursor === "theme"
        ? animated
          ? id === "vapor"
            ? "trail"
            : id === "obsidian"
              ? "ring"
              : "glow"
          : "off"
        : preference.cursor

    if (reduced.matches || !fine.matches || !active || lowPower) cursor = "off"
    syncPointerListeners(cursor !== "off")
  }

  const changed = (event: Event) => {
    // SAFETY: crimecode:effects-changed is dispatched exclusively by saveEffects above with EffectsPreference detail.
    const custom = event as CustomEvent<EffectsPreference>
    preference = custom.detail
    refresh()
  }

  const stored = (event: StorageEvent) => {
    if (event.key === KEY) {
      preference = readEffects()
      refresh()
    }
  }

  const pause = () => {
    clear()
    refresh()
  }

  window.addEventListener("blur", pause)
  window.addEventListener("focus", refresh)
  window.addEventListener("crimecode:theme-changed", refresh)
  window.addEventListener("crimecode:effects-changed", changed)
  window.addEventListener("storage", stored)
  document.addEventListener("visibilitychange", refresh)
  reduced.addEventListener("change", refresh)
  fine.addEventListener("change", refresh)
  refresh()

  return () => {
    syncPointerListeners(false)
    clear()
    root.removeAttribute("data-oc-motion")
    root.removeAttribute("data-oc-reduced-motion")
    window.removeEventListener("blur", pause)
    window.removeEventListener("focus", refresh)
    window.removeEventListener("crimecode:theme-changed", refresh)
    window.removeEventListener("crimecode:effects-changed", changed)
    window.removeEventListener("storage", stored)
    document.removeEventListener("visibilitychange", refresh)
    reduced.removeEventListener("change", refresh)
    fine.removeEventListener("change", refresh)
  }
}
