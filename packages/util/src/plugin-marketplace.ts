export * as PluginMarketplace from "./plugin-marketplace.js"

import { createHash } from "node:crypto"
import { execFile } from "node:child_process"
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { Global } from "./global.js"

const run = promisify(execFile)

/**
 * A plugin entry in a Claude-compatible `.claude-plugin/marketplace.json`.
 * Component fields are passed through so marketplace owners can inline them,
 * exactly like Claude Code does.
 */
export interface MarketplaceEntry {
  readonly name: string
  readonly source: string | MarketplaceEntrySource
  readonly description?: string
  readonly version?: string
  readonly author?: unknown
  readonly category?: string
  readonly tags?: readonly string[]
  readonly homepage?: string
  readonly repository?: string
  readonly license?: string
  readonly skills?: unknown
  readonly commands?: unknown
  readonly agents?: unknown
  readonly hooks?: unknown
  readonly mcpServers?: unknown
}

export interface MarketplaceEntrySource {
  readonly source: "github" | "url" | "git" | "npm"
  readonly repo?: string
  readonly url?: string
  readonly ref?: string
  readonly path?: string
  readonly package?: string
}

export interface MarketplaceManifest {
  readonly name: string
  readonly owner?: unknown
  readonly description?: string
  readonly version?: string
  readonly plugins: readonly MarketplaceEntry[]
}

export interface RegisteredMarketplace {
  readonly name: string
  readonly source: string
  readonly manifest?: MarketplaceManifest
  readonly addedAt: string
  readonly updatedAt: string
  readonly error?: string
}

export interface InstalledPlugin {
  readonly name: string
  readonly marketplace: string
  readonly version?: string
  readonly description?: string
  readonly path: string
  readonly source: string
  readonly installedAt: string
}

export interface AvailablePlugin {
  readonly name: string
  readonly marketplace: string
  readonly description?: string
  readonly version?: string
  readonly category?: string
  readonly tags: readonly string[]
  readonly source: string
  readonly installed: boolean
}

export interface PluginManifest {
  readonly name?: string
  readonly version?: string
  readonly description?: string
  readonly author?: unknown
  readonly homepage?: string
  readonly repository?: string
  readonly license?: string
  readonly skills?: unknown
  readonly commands?: unknown
  readonly agents?: unknown
  readonly hooks?: unknown
  readonly mcpServers?: unknown
}

export interface PluginComponents {
  /** Absolute paths to `SKILL.md` files (or flat markdown skill files). */
  readonly skills: readonly string[]
  /** Absolute paths to command markdown files. */
  readonly commands: readonly string[]
  /** Absolute paths to agent markdown files. */
  readonly agents: readonly string[]
  /** MCP servers keyed by name, in CrimeCode/Claude config shape. */
  readonly mcpServers: Readonly<Record<string, unknown>>
  /** Absolute path to `hooks/hooks.json` when the bundle ships one. */
  readonly hooks?: string
  /** The parsed plugin manifest, when the bundle has one. */
  readonly manifest?: PluginManifest
}

export class MarketplaceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "MarketplaceError"
  }
}

const cacheDirectory = path.join(Global.Path.cache, "plugin-marketplace")
const dataDirectory = path.join(Global.Path.data, "plugin-marketplace")
const pluginsDirectory = path.join(dataDirectory, "plugins")
const marketplacesFile = path.join(dataDirectory, "marketplaces.json")
const installedFile = path.join(dataDirectory, "installed.json")

export function paths() {
  return {
    root: dataDirectory,
    plugins: pluginsDirectory,
    marketplaces: marketplacesFile,
    installed: installedFile,
    cache: cacheDirectory,
  }
}

function sanitize(value: string) {
  return value
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
}

function expand(target: string) {
  if (target === "~") return os.homedir()
  if (target.startsWith("~/") || target.startsWith("~\\")) return path.join(os.homedir(), target.slice(2))
  return target
}

async function exists(target: string) {
  return stat(target).then(
    () => true,
    () => false,
  )
}

async function isDirectory(target: string) {
  return stat(target).then(
    (info) => info.isDirectory(),
    () => false,
  )
}

async function readJson<T>(target: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(target, "utf8")) as T
  } catch {
    return undefined
  }
}

async function writeJson(target: string, value: unknown) {
  await mkdir(path.dirname(target), { recursive: true })
  const temporary = `${target}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  await rename(temporary, target).catch(async () => {
    await rm(target, { force: true })
    await rename(temporary, target)
  })
}

interface ParsedSource {
  readonly type: "local" | "git" | "url"
  readonly location: string
  readonly ref?: string
  readonly subpath?: string
}

export function parseSource(source: string): ParsedSource {
  const trimmed = source.trim()
  if (!trimmed) throw new MarketplaceError("Marketplace source cannot be empty")
  if (/^https?:\/\//i.test(trimmed) && /\.json($|\?)/i.test(trimmed)) return { type: "url", location: trimmed }
  if (/^(github|gitlab|bitbucket):/i.test(trimmed)) {
    const [host, rest] = trimmed.split(":", 2)
    const [repository, fragment] = splitFragment(rest ?? "")
    return {
      type: "git",
      location: `https://${host}.com/${repository.replace(/\.git$/i, "")}.git`,
      ...fragmentInfo(fragment),
    }
  }
  if (/^(git\+|git@|https?:\/\/).*/i.test(trimmed) && /(\.git|github\.com|gitlab\.com|bitbucket\.org)/i.test(trimmed)) {
    const [location, fragment] = splitFragment(trimmed.replace(/^git\+/i, ""))
    return { type: "git", location, ...fragmentInfo(fragment) }
  }
  const [location, fragment] = splitFragment(trimmed)
  return { type: "local", location: path.resolve(expand(location)), ...fragmentInfo(fragment) }
}

function splitFragment(value: string): [string, string | undefined] {
  const index = value.indexOf("#")
  if (index === -1) return [value, undefined]
  return [value.slice(0, index), value.slice(index + 1)]
}

function fragmentInfo(fragment: string | undefined) {
  if (!fragment) return {}
  if (fragment.startsWith("path:")) return { subpath: fragment.slice("path:".length) }
  return { ref: fragment }
}

function cacheKey(source: ParsedSource) {
  return createHash("sha256").update(`${source.type}:${source.location}:${source.ref ?? ""}`).digest("hex").slice(0, 16)
}

async function checkout(source: ParsedSource) {
  if (source.type !== "git") throw new MarketplaceError("Not a Git marketplace source")
  const directory = path.join(cacheDirectory, "repositories", `${sanitize(path.basename(source.location, ".git"))}-${cacheKey(source)}`)
  if (await exists(path.join(directory, ".git"))) {
    await run("git", ["-C", directory, "fetch", "--depth", "1", "origin"], { windowsHide: true }).catch(() => undefined)
    const ref = source.ref ?? "HEAD"
    await run("git", ["-C", directory, "reset", "--hard", `origin/${ref}`], { windowsHide: true }).catch(() =>
      run("git", ["-C", directory, "reset", "--hard", ref], { windowsHide: true }).catch(() => undefined),
    )
    return directory
  }
  await mkdir(path.dirname(directory), { recursive: true })
  await rm(directory, { recursive: true, force: true })
  const args = ["clone", "--depth", "1"]
  if (source.ref) args.push("--branch", source.ref)
  args.push(source.location, directory)
  try {
    await run("git", args, { windowsHide: true })
  } catch (error) {
    throw new MarketplaceError(
      `Failed to clone marketplace ${source.location}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  return directory
}

async function resolveDirectory(source: ParsedSource) {
  if (source.type === "local") return path.resolve(source.location, source.subpath ?? "")
  if (source.type === "git") {
    const directory = await checkout(source)
    return path.resolve(directory, source.subpath ?? "")
  }
  throw new MarketplaceError("A remote JSON manifest is not a directory")
}

/** Reads a marketplace manifest from a local path, Git URL, or remote JSON URL. */
export async function readMarketplace(source: string): Promise<{ manifest: MarketplaceManifest; root: string }> {
  const parsed = parseSource(source)
  if (parsed.type === "url") {
    const response = await fetch(parsed.location)
    if (!response.ok) throw new MarketplaceError(`Failed to fetch marketplace ${parsed.location}: ${response.status}`)
    return { manifest: decodeManifest(await response.json(), parsed.location), root: parsed.location }
  }
  const directory = await resolveDirectory(parsed)
  const direct = parsed.type === "local" && /\.json$/i.test(directory) ? await readJson<unknown>(directory) : undefined
  if (direct !== undefined) return { manifest: decodeManifest(direct, directory), root: path.dirname(directory) }
  for (const candidate of [
    path.join(directory, ".claude-plugin", "marketplace.json"),
    path.join(directory, "marketplace.json"),
  ]) {
    const manifest = await readJson<unknown>(candidate)
    if (manifest !== undefined) return { manifest: decodeManifest(manifest, candidate), root: directory }
  }
  throw new MarketplaceError(`No .claude-plugin/marketplace.json found in ${directory}`)
}

function decodeManifest(input: unknown, source: string): MarketplaceManifest {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new MarketplaceError(`Invalid marketplace manifest: ${source}`)
  const value = input as Record<string, unknown>
  if (typeof value.name !== "string" || !value.name.trim())
    throw new MarketplaceError(`Marketplace manifest is missing a name: ${source}`)
  if (!Array.isArray(value.plugins)) throw new MarketplaceError(`Marketplace manifest is missing a plugins array: ${source}`)
  const plugins = value.plugins.map((entry, index) => decodeEntry(entry, `${source} plugins[${index}]`))
  return {
    name: value.name,
    ...(value.owner === undefined ? {} : { owner: value.owner }),
    ...(typeof value.description === "string" ? { description: value.description } : {}),
    ...(typeof value.version === "string" ? { version: value.version } : {}),
    plugins,
  }
}

function decodeEntry(input: unknown, source: string): MarketplaceEntry {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new MarketplaceError(`Invalid plugin entry: ${source}`)
  const value = input as Record<string, unknown>
  if (typeof value.name !== "string" || !value.name.trim())
    throw new MarketplaceError(`Plugin entry is missing a name: ${source}`)
  const pluginSource = value.source
  if (typeof pluginSource !== "string" && (!pluginSource || typeof pluginSource !== "object"))
    throw new MarketplaceError(`Plugin "${value.name}" is missing a source: ${source}`)
  return {
    ...value,
    name: value.name,
    source: pluginSource as MarketplaceEntry["source"],
  } as MarketplaceEntry
}

export async function listMarketplaces(): Promise<RegisteredMarketplace[]> {
  return (await readJson<RegisteredMarketplace[]>(marketplacesFile)) ?? []
}

async function saveMarketplaces(marketplaces: readonly RegisteredMarketplace[]) {
  await writeJson(marketplacesFile, marketplaces)
}

export async function registerMarketplace(source: string): Promise<RegisteredMarketplace> {
  const { manifest, root } = await readMarketplace(source)
  const now = new Date().toISOString()
  const marketplaces = await listMarketplaces()
  const existing = marketplaces.find((entry) => entry.name === manifest.name)
  const record: RegisteredMarketplace = {
    name: manifest.name,
    source: source.trim() || root,
    manifest,
    addedAt: existing?.addedAt ?? now,
    updatedAt: now,
  }
  await saveMarketplaces([...marketplaces.filter((entry) => entry.name !== manifest.name), record])
  return record
}

export async function removeMarketplace(name: string): Promise<boolean> {
  const marketplaces = await listMarketplaces()
  const next = marketplaces.filter((entry) => entry.name !== name)
  if (next.length === marketplaces.length) return false
  await saveMarketplaces(next)
  return true
}

/** Re-reads every registered marketplace so catalog edits show up without re-adding it. */
export async function refreshMarketplaces(): Promise<RegisteredMarketplace[]> {
  const marketplaces = await listMarketplaces()
  const refreshed = await Promise.all(
    marketplaces.map(async (entry): Promise<RegisteredMarketplace> => {
      try {
        const { manifest } = await readMarketplace(entry.source)
        return { ...entry, manifest, updatedAt: new Date().toISOString() }
      } catch (error) {
        return {
          ...entry,
          error: error instanceof Error ? error.message : String(error),
          updatedAt: new Date().toISOString(),
        }
      }
    }),
  )
  await saveMarketplaces(refreshed)
  return refreshed
}

function sourceLabel(entry: MarketplaceEntry, marketplace: RegisteredMarketplace) {
  if (typeof entry.source === "string") return entry.source
  if (entry.source.source === "github" && entry.source.repo)
    return `github:${entry.source.repo}${entry.source.ref ? `#${entry.source.ref}` : ""}`
  if (entry.source.url) return entry.source.url
  if (entry.source.package) return `npm:${entry.source.package}`
  return `${entry.name}@${marketplace.name}`
}

export async function listAvailable(): Promise<AvailablePlugin[]> {
  const marketplaces = await refreshMarketplaces()
  const installed = new Set((await listInstalled()).map((entry) => `${entry.name}@${entry.marketplace}`))
  return marketplaces
    .flatMap((marketplace) =>
      (marketplace.manifest?.plugins ?? []).map((entry): AvailablePlugin => {
        const qualified = `${entry.name}@${marketplace.name}`
        return {
          name: entry.name,
          marketplace: marketplace.name,
          ...(entry.description === undefined ? {} : { description: entry.description }),
          ...(entry.version === undefined ? {} : { version: entry.version }),
          ...(entry.category === undefined ? {} : { category: entry.category }),
          tags: entry.tags ?? [],
          source: sourceLabel(entry, marketplace),
          installed: installed.has(qualified),
        }
      }),
    )
    .sort((a, b) => a.name.localeCompare(b.name) || a.marketplace.localeCompare(b.marketplace))
}

function parseQualified(spec: string): { name: string; marketplace?: string } {
  const trimmed = spec.trim()
  if (!trimmed) throw new MarketplaceError("Plugin name cannot be empty")
  const index = trimmed.lastIndexOf("@")
  if (index <= 0) return { name: trimmed }
  return { name: trimmed.slice(0, index), marketplace: trimmed.slice(index + 1) }
}

async function findEntry(name: string, marketplace?: string) {
  const marketplaces = await refreshMarketplaces()
  const candidates = marketplaces.filter((entry) => marketplace === undefined || entry.name === marketplace)
  for (const item of candidates) {
    const entry = item.manifest?.plugins.find((plugin) => plugin.name === name)
    if (entry) return { entry, marketplace: item }
  }
  throw new MarketplaceError(
    marketplace
      ? `Plugin "${name}" not found in marketplace "${marketplace}"`
      : `Plugin "${name}" not found in any registered marketplace`,
  )
}

async function installSource(entry: MarketplaceEntry, marketplace: RegisteredMarketplace) {
  const root = await resolveDirectory(parseSource(marketplace.source))
  const pluginSource = entry.source
  if (typeof pluginSource === "string") {
    if (/^(github|gitlab|bitbucket):/i.test(pluginSource)) {
      return (await resolveDirectory(parseSource(pluginSource))) + ""
    }
    if (/^(git\+|https?:\/\/|git@)/i.test(pluginSource) && !(await exists(path.resolve(root, pluginSource)))) {
      return await resolveDirectory(parseSource(pluginSource))
    }
    const resolved = path.resolve(root, pluginSource)
    if (await exists(resolved)) return resolved
    throw new MarketplaceError(`Plugin source not found: ${pluginSource}`)
  }
  if (pluginSource.source === "github" && pluginSource.repo) {
    const resolved = await resolveDirectory(
      parseSource(`github:${pluginSource.repo}${pluginSource.ref ? `#${pluginSource.ref}` : ""}`),
    )
    return pluginSource.path ? path.join(resolved, pluginSource.path) : resolved
  }
  if (pluginSource.url) {
    const url = pluginSource.ref ? `${pluginSource.url}#${pluginSource.ref}` : pluginSource.url
    const resolved = await resolveDirectory(parseSource(url))
    return pluginSource.path ? path.join(resolved, pluginSource.path) : resolved
  }
  if (pluginSource.package) {
    throw new MarketplaceError(
      `npm plugin sources are not supported by the marketplace installer yet: ${pluginSource.package}`,
    )
  }
  throw new MarketplaceError(`Unsupported plugin source for "${entry.name}"`)
}

async function copyDirectory(from: string, to: string) {
  await rm(to, { recursive: true, force: true })
  await mkdir(path.dirname(to), { recursive: true })
  await cp(from, to, {
    recursive: true,
    filter: (source) => {
      const name = path.basename(source)
      return name !== ".git" && name !== "node_modules"
    },
  })
}

export async function readPluginManifest(directory: string): Promise<PluginManifest | undefined> {
  for (const candidate of [path.join(directory, ".claude-plugin", "plugin.json"), path.join(directory, "plugin.json")]) {
    const manifest = await readJson<PluginManifest>(candidate)
    if (manifest) return manifest
  }
  return undefined
}

async function scanFiles(directory: string, pattern: (file: string) => boolean, depth = 0): Promise<string[]> {
  if (depth > 8) return []
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
  const files: string[] = []
  for (const entry of entries) {
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue
    const target = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await scanFiles(target, pattern, depth + 1)))
    } else if (entry.isFile() && pattern(target)) {
      files.push(target)
    }
  }
  return files
}

function stringArray(value: unknown): string[] {
  if (typeof value === "string") return [value]
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string")
  return []
}

/** Resolves the Claude-compatible components a bundle ships. */
export async function pluginComponents(directory: string): Promise<PluginComponents> {
  const manifest = await readPluginManifest(directory)
  const skills = await scanFiles(path.join(directory, "skills"), (file) => file.endsWith("SKILL.md"))
  // Claude also accepts flat skill files directly in `skills/`. Nested `.md` files are references.
  const flatSkills = (await readdir(path.join(directory, "skills"), { withFileTypes: true }).catch(() => []))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => path.join(directory, "skills", entry.name))
  const commands = await scanFiles(path.join(directory, "commands"), (file) => file.endsWith(".md"))
  const agents = await scanFiles(path.join(directory, "agents"), (file) => file.endsWith(".md"))
  for (const entry of stringArray(manifest?.skills)) {
    const target = path.resolve(directory, entry)
    if (await isDirectory(target)) skills.push(...(await scanFiles(target, (file) => file.endsWith("SKILL.md"))))
    else if (target.endsWith(".md")) skills.push(target)
  }
  for (const entry of stringArray(manifest?.commands)) {
    const target = path.resolve(directory, entry)
    if (await isDirectory(target)) commands.push(...(await scanFiles(target, (file) => file.endsWith(".md"))))
    else if (target.endsWith(".md")) commands.push(target)
  }
  for (const entry of stringArray(manifest?.agents)) {
    const target = path.resolve(directory, entry)
    if (await isDirectory(target)) agents.push(...(await scanFiles(target, (file) => file.endsWith(".md"))))
    else if (target.endsWith(".md")) agents.push(target)
  }

  const inline = await readJson<Record<string, unknown>>(path.join(directory, ".mcp.json"))
  const mcpServers = {
    ...(inline && typeof inline === "object" && inline.mcpServers && typeof inline.mcpServers === "object"
      ? (inline.mcpServers as Record<string, unknown>)
      : {}),
    ...(manifest?.mcpServers && typeof manifest.mcpServers === "object"
      ? (manifest.mcpServers as Record<string, unknown>)
      : {}),
  }
  const hooks = await stat(path.join(directory, "hooks", "hooks.json")).then(
    (info) => (info.isFile() ? path.join(directory, "hooks", "hooks.json") : undefined),
    () => undefined,
  )
  return {
    skills: [...new Set([...skills, ...flatSkills])].sort(),
    commands: [...new Set(commands)].sort(),
    agents: [...new Set(agents)].sort(),
    mcpServers,
    ...(hooks === undefined ? {} : { hooks }),
    ...(manifest === undefined ? {} : { manifest }),
  }
}

export async function listInstalled(): Promise<InstalledPlugin[]> {
  return ((await readJson<InstalledPlugin[]>(installedFile)) ?? []).sort(
    (a, b) => a.name.localeCompare(b.name) || a.marketplace.localeCompare(b.marketplace),
  )
}

async function saveInstalled(plugins: readonly InstalledPlugin[]) {
  await writeJson(installedFile, plugins)
}

export async function installPlugin(spec: string): Promise<InstalledPlugin> {
  const { name, marketplace: marketplaceName } = parseQualified(spec)
  const { entry, marketplace } = await findEntry(name, marketplaceName)
  const source = await installSource(entry, marketplace)
  const directory = path.join(pluginsDirectory, sanitize(marketplace.name), sanitize(entry.name))
  await copyDirectory(source, directory)
  const manifest = await readPluginManifest(directory)
  const record: InstalledPlugin = {
    name: entry.name,
    marketplace: marketplace.name,
    ...(manifest?.version ?? entry.version ? { version: manifest?.version ?? entry.version } : {}),
    ...(entry.description === undefined ? {} : { description: entry.description }),
    path: directory,
    source: sourceLabel(entry, marketplace),
    installedAt: new Date().toISOString(),
  }
  const installed = await listInstalled()
  await saveInstalled([...installed.filter((item) => !(item.name === record.name && item.marketplace === record.marketplace)), record])
  return record
}

export async function removePlugin(spec: string): Promise<boolean> {
  const { name, marketplace } = parseQualified(spec)
  const installed = await listInstalled()
  const matches = (item: InstalledPlugin) =>
    item.name === name && (marketplace === undefined || item.marketplace === marketplace)
  const removed = installed.filter(matches)
  if (removed.length === 0) return false
  for (const item of removed) await rm(item.path, { recursive: true, force: true })
  await saveInstalled(installed.filter((item) => !matches(item)))
  return true
}

/** Returns the installed record for a qualified or unqualified plugin name. */
export async function findInstalled(spec: string): Promise<InstalledPlugin | undefined> {
  const { name, marketplace } = parseQualified(spec)
  const installed = await listInstalled()
  return installed.find(
    (item) => item.name === name && (marketplace === undefined || item.marketplace === marketplace),
  )
}

export function qualified(entry: { name: string; marketplace: string }) {
  return `${entry.name}@${entry.marketplace}`
}
