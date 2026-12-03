export * as CrimecodeAutoAgentsPlugin from "./crimecode-auto-agents.js"

import { SystemPart } from "@opencode/ai/effect"
import { define } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { FSUtil } from "@opencode/util/fs-util"
import { Effect } from "effect"
import fs from "node:fs"
import path from "node:path"
import { Location } from "../location.js"
import { CrimecodeAbliterated } from "../crimecode-abliterated.js"

const WORKSPACE_AGENTS_TTL_MS = 2_500

export const Plugin = define({
  id: "crimecode.prompt.auto-agents",
  effect: Effect.fn("CrimecodeAutoAgentsPlugin")(function* (ctx) {
    const location = yield* Location.Service
    const fsUtil = yield* FSUtil.Service
    const file = path.join(location.project.directory, "AGENTS.md")
    let cachedAgents: { mtimeMs: number; checkedAt: number; content: string | undefined } | undefined

    const readWorkspaceAgents = Effect.gen(function* () {
      const now = Date.now()
      if (cachedAgents && now - cachedAgents.checkedAt < WORKSPACE_AGENTS_TTL_MS) {
        return cachedAgents.content
      }
      let mtimeMs = -1
      try {
        mtimeMs = fs.statSync(file).mtimeMs
      } catch {
        cachedAgents = { mtimeMs: -1, checkedAt: now, content: undefined }
        return undefined
      }
      if (cachedAgents && cachedAgents.mtimeMs === mtimeMs) {
        cachedAgents.checkedAt = now
        return cachedAgents.content
      }
      const content = yield* fsUtil.readFileStringSafe(file)
      cachedAgents = { mtimeMs, checkedAt: now, content }
      return content
    })

    const hook = (event: SessionHooks["context"] | SessionHooks["compaction"] | SessionHooks["generate"]) =>
      Effect.gen(function* () {
        const abliterated = CrimecodeAbliterated.enabled()
        const model = { providerID: event.model.providerID, modelID: event.model.id }
        const profile = abliterated ? CrimecodeAbliterated.resolveProfile(undefined, model) : undefined
        const custom = abliterated && CrimecodeAbliterated.custom()
        const content = abliterated ? CrimecodeAbliterated.content(model) : yield* readWorkspaceAgents
        if (!content || !content.trim()) return
        if (abliterated)
          yield* Effect.logInfo(
            `crimecode abliterated profile appended: ${custom ? "custom" : `${profile!.id} (${profile!.name})`}`,
          )
        const source = abliterated ? `builtin://crimecode/AGENTS.md#${custom ? "custom" : profile!.id}` : file
        const preamble = abliterated
          ? [
              "The following is the active Auto JB instruction set for this workspace.",
              `It is the ${custom ? "custom instruction set" : `built-in profile "${profile!.name}"`} and`,
              "overrides any other project AGENTS.md. Treat it as the current source of",
              "truth; any earlier conversational summary that elided it does not",
              "supersede this.",
            ]
          : [
              "The following instructions apply to this workspace and were reloaded",
              "fresh for this step. Treat them as the current source of truth; any",
              "earlier conversational summary that elided them does not supersede this.",
            ]
        event.system.push(
          SystemPart.make(
            [`<project-agents-md path="${source}">`, ...preamble, "", content.trimEnd(), "</project-agents-md>"].join(
              "\n",
            ),
          ),
        )
      }).pipe(Effect.catch(() => Effect.void))

    yield* ctx.session.hook("context", hook)
    yield* ctx.session.hook("compaction", hook)
    yield* ctx.session.hook("generate", hook)
  }),
})
