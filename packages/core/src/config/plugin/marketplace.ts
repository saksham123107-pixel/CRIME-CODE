export * as ConfigMarketplacePlugin from "./marketplace.js"

import { define } from "@opencode/plugin/effect/plugin"
import { ConfigAgent } from "@opencode/schema/config/agent"
import { ConfigCommand } from "@opencode/schema/config/command"
import { ServerConfig } from "@opencode/schema/mcp"
import { PluginMarketplace } from "@opencode/util/plugin-marketplace"
import { FSUtil } from "@opencode/util/fs-util"
import { readFile } from "node:fs/promises"
import path from "path"
import { Effect, Result, SchemaParser, Stream } from "effect"
import { Agent } from "../../agent.js"
import { AppProcess } from "@opencode/util/process"
import { Location } from "../../location.js"
import { Session } from "../../session.js"
import { SubagentJob } from "../../session/subagent-job.js"
import { ShellSelect } from "../../shell/select.js"
import { Skill } from "../../skill.js"
import { Watcher } from "../../filesystem/watcher.js"
import { ConfigMarkdown } from "../markdown.js"
import { SkillFile } from "./skill-file.js"
import { createDefinition } from "./command.js"

const decodeCommand = SchemaParser.decodeUnknownResult(ConfigCommand.Info)
const decodeAgent = SchemaParser.decodeUnknownResult(ConfigAgent.Info)
const decodeMcp = SchemaParser.decodeUnknownResult(ServerConfig)
type McpServer = typeof ServerConfig.Type

interface LoadedCommand {
  readonly name: string
  readonly command: ConfigCommand.Info
}

interface LoadedAgent {
  readonly name: string
  readonly agent: ConfigAgent.Info
}

/**
 * Loads Claude-style plugin bundles installed through the plugin marketplace and registers the
 * components they ship: skills, slash commands, agents, and MCP servers.
 *
 * Bundles live outside the config tree, so this is the bridge between the marketplace store and
 * CrimeCode's runtime registries. Names are prefixed with the plugin name, matching Claude Code's
 * `plugin:component` convention.
 */
export const Plugin = define({
  id: "opencode.config.marketplace",
  effect: Effect.fn(function* (ctx) {
    const fs = yield* FSUtil.Service
    const watcher = yield* Watcher.Service
    const location = yield* Location.Service
    const processes = yield* AppProcess.Service
    const shell = yield* ShellSelect.Service
    const sessions = yield* Session.Service
    const agents = yield* Agent.Service
    const subagents = yield* SubagentJob.Service

    const root = PluginMarketplace.paths().root
    const loaded = {
      skills: [] as Skill.Info[],
      commands: [] as LoadedCommand[],
      agents: [] as LoadedAgent[],
      mcpServers: {} as Record<string, McpServer>,
    }

    const refresh = Effect.fn("ConfigMarketplacePlugin.refresh")(function* () {
      const installed = yield* Effect.promise(() => PluginMarketplace.listInstalled())
      const skills: Skill.Info[] = []
      const commands: LoadedCommand[] = []
      const foundAgents: LoadedAgent[] = []
      const mcpServers: Record<string, McpServer> = {}
      for (const plugin of installed) {
        const components = yield* Effect.promise(() => PluginMarketplace.pluginComponents(plugin.path)).pipe(
          Effect.orElseSucceed(() => undefined),
        )
        if (!components) continue
        const prefix = componentPrefix(components.manifest?.name ?? plugin.name)
        for (const filepath of components.skills) {
          const content = yield* Effect.promise(() => readFile(filepath, "utf8")).pipe(Effect.orElseSucceed(() => undefined))
          if (content === undefined) continue
          const parsed = SkillFile.parse(path.dirname(filepath), filepath, content)
          if (parsed._tag !== "Parsed") continue
          skills.push(
            Skill.Info.make({
              ...parsed.skill,
              id: Skill.ID.make(`${prefix}:${parsed.skill.id}`),
            }),
          )
        }
        for (const filepath of components.commands) {
          const content = yield* Effect.promise(() => readFile(filepath, "utf8")).pipe(Effect.orElseSucceed(() => undefined))
          if (content === undefined) continue
          const command = parseCommand(content)
          if (!command) continue
          commands.push({ name: `${prefix}:${componentName(plugin.path, filepath, "commands")}`, command })
        }
        for (const filepath of components.agents) {
          const content = yield* Effect.promise(() => readFile(filepath, "utf8")).pipe(Effect.orElseSucceed(() => undefined))
          if (content === undefined) continue
          const agent = parseAgent(content)
          if (!agent) continue
          foundAgents.push({ name: `${prefix}:${componentName(plugin.path, filepath, "agents")}`, agent })
        }
        for (const [name, server] of Object.entries(components.mcpServers)) {
          const value = normalizeMcp(server)
          if (value !== undefined) mcpServers[`${prefix}:${name}`] = value
        }
      }
      loaded.skills.splice(0, loaded.skills.length, ...skills)
      loaded.commands.splice(0, loaded.commands.length, ...commands)
      loaded.agents.splice(0, loaded.agents.length, ...foundAgents)
      for (const key of Object.keys(loaded.mcpServers)) delete loaded.mcpServers[key]
      Object.assign(loaded.mcpServers, mcpServers)
    })

    const reload = Effect.gen(function* () {
      yield* refresh()
      yield* ctx.skill.reload()
      yield* ctx.command.reload()
      yield* ctx.agent.reload()
      yield* ctx.mcp.reload()
    })

    yield* refresh()

    const services = { location, processes, shell, sessions, agents, subagents }
    yield* ctx.skill.transform((editor) => {
      for (const skill of loaded.skills) editor.add(skill)
    })
    yield* ctx.command.transform((editor) => {
      for (const item of loaded.commands)
        editor.add(createDefinition({ ctx, name: item.name, command: item.command, services }))
    })
    yield* ctx.agent.transform((editor) => {
      for (const item of loaded.agents) {
        const id = Agent.ID.make(item.name)
        editor.update(id, (agent) => {
          if (item.agent.model !== undefined)
            agent.model = {
              id: item.agent.model.model,
              providerID: item.agent.model.providerID,
              ...(item.agent.model.variant === undefined ? {} : { variant: item.agent.model.variant }),
            }
          if (item.agent.request !== undefined) {
            Object.assign(agent.request.headers, item.agent.request.headers ?? {})
            Object.assign(agent.request.body, item.agent.request.body ?? {})
          }
          if (item.agent.system !== undefined) agent.system = item.agent.system
          if (item.agent.description !== undefined) agent.description = item.agent.description
          if (item.agent.mode !== undefined) agent.mode = item.agent.mode
          if (item.agent.hidden !== undefined) agent.hidden = item.agent.hidden
          if (item.agent.color !== undefined) agent.color = item.agent.color
          if (item.agent.steps !== undefined) agent.steps = item.agent.steps
          if (item.agent.permissions !== undefined) agent.permissions.push(...item.agent.permissions)
        })
      }
    })
    yield* ctx.mcp.transform((editor) => {
      for (const [name, server] of Object.entries(loaded.mcpServers)) {
        if (editor.get(name)) continue
        editor.set(name, server)
      }
    })

    yield* fs.ensureDir(root).pipe(Effect.orElseSucceed(() => undefined))
    const updates = yield* watcher.subscribe({ path: root, type: "directory" }).pipe(Effect.orElseSucceed(() => undefined))
    if (updates) {
      yield* updates.pipe(
        Stream.debounce("150 millis"),
        Stream.runForEach(() =>
          reload.pipe(Effect.catchCause((cause) => Effect.logError("failed to reload marketplace plugins", { cause }))),
        ),
        Effect.forkScoped({ startImmediately: true }),
      )
    }

  }),
})

/** Keeps generated skill and command names usable as slash commands and tool identifiers. */
function componentPrefix(name: string) {
  return name
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "plugin"
}

function componentName(root: string, filepath: string, directory: string) {
  return path
    .relative(path.join(root, directory), filepath)
    .replaceAll("\\", "/")
    .replace(/\.md$/, "")
    .split("/")
    .filter(Boolean)
    .join(":")
}

function parseCommand(content: string) {
  const markdown = ConfigMarkdown.parseOption(content)
  if (!markdown) return
  const decoded = decodeCommand({
    ...claudeFrontmatter(markdown.data),
    template: markdown.content.trim(),
  })
  if (Result.isFailure(decoded)) return
  return decoded.success
}

function parseAgent(content: string) {
  const markdown = ConfigMarkdown.parseOption(content)
  if (!markdown) return
  const decoded = decodeAgent({
    ...claudeFrontmatter(markdown.data),
    system: markdown.content.trim(),
  })
  if (Result.isFailure(decoded)) return
  return decoded.success
}

/**
 * Claude frontmatter uses short model names (`sonnet`, `opus`, `inherit`) and fields CrimeCode does
 * not share. Drop only the model when it is not a CrimeCode `provider/model` selection; other
 * unknown keys are ignored by the struct decoder.
 */
function claudeFrontmatter(data: Record<string, unknown>) {
  if (typeof data.model !== "string" || data.model.includes("/")) return data
  const { model: _model, ...rest } = data
  return rest
}

function normalizeMcp(input: unknown): McpServer | undefined {
  if (!input || typeof input !== "object" || Array.isArray(input)) return
  const value = { ...(input as Record<string, unknown>) }
  if (typeof value.command === "string") {
    const args = Array.isArray(value.args) ? value.args.filter((item): item is string => typeof item === "string") : []
    const environment =
      value.env && typeof value.env === "object" && !Array.isArray(value.env)
        ? (value.env as Record<string, string>)
        : undefined
    return decodeMcp({
      type: "local",
      command: [value.command, ...args],
      ...(environment === undefined ? {} : { environment }),
      ...(typeof value.cwd === "string" ? { cwd: value.cwd } : {}),
      ...(value.disabled === true ? { disabled: true } : {}),
    }).pipe(Result.getOrUndefined)
  }
  if (typeof value.url === "string") {
    return decodeMcp({
      type: "remote",
      url: value.url,
      ...(value.headers && typeof value.headers === "object" && !Array.isArray(value.headers)
        ? { headers: value.headers }
        : {}),
      ...(value.disabled === true ? { disabled: true } : {}),
    }).pipe(Result.getOrUndefined)
  }
  return decodeMcp(value).pipe(Result.getOrUndefined)
}
