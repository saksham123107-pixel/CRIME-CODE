#!/usr/bin/env bun
// script/release-assets.ts
// Assembles and verifies the publishable CrimeCode release bundle.
//
// Inputs (produced earlier by script/build-installer.ts):
//   installer/dist/CrimeCode-Setup.exe
//   packages/cli/dist-cli/cli-windows-x64-baseline/bin/opencode.exe
//   script/install-cli.ps1
//
// Output: dist/release/
//   CrimeCode-Setup.exe
//   crimecode.exe
//   install-cli.ps1
//   CrimeCode-<version>-source.zip
//   update.json
//   cli.json
//   SHA256SUMS
import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import { copyFile, mkdir, readFile, readdir, rm, stat } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { $ } from "bun"

const root = path.resolve(import.meta.dir, "..")
process.chdir(root)

const version = (await readFile("VERSION", "utf8")).trim()
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`VERSION must be semver-like, got ${version}`)

const tag = process.env.CRIMECODE_TAG || `v${version}`
if (tag !== `v${version}`) throw new Error(`CRIMECODE_TAG ${tag} does not match VERSION v${version}`)

const repository = process.env.GITHUB_REPOSITORY || "Tazmyan/CrimeCode"
const updateUrl =
  process.env.CRIMECODE_UPDATE_URL || `https://github.com/${repository}/releases/latest/download/CrimeCode-Setup.exe`
if (!updateUrl.startsWith("https://")) throw new Error(`CRIMECODE_UPDATE_URL must be https, got ${updateUrl}`)

const installer = "installer/dist/CrimeCode-Setup.exe"
const cliCandidates = [
  "packages/cli/dist-cli/cli-windows-x64-baseline/bin/opencode.exe",
  "packages/cli/dist/cli-windows-x64-baseline/bin/opencode.exe",
]
const installScript = "script/install-cli.ps1"
const release = path.join(root, "dist", "release")
const installerName = "CrimeCode-Setup.exe"
const cliName = "crimecode.exe"
const sourceName = `CrimeCode-${version}-source.zip`

async function exists(target: string) {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}

async function requireFile(file: string, label: string, minimum: number) {
  if (!(await exists(file))) throw new Error(`${label} is missing: ${file}`)
  const size = (await stat(file)).size
  if (size < minimum) throw new Error(`${label} is suspiciously small: ${file} (${size} bytes)`)
}

function sha256(file: string) {
  return new Promise<string>((resolve, reject) => {
    const hash = createHash("sha256")
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")))
  })
}

const EXCLUDED_DIR_NAMES = new Set([
  ".git",
  "node_modules",
  ".worktrees",
  ".secrets",
  ".idea",
  ".vscode",
  ".codex",
  "playground",
  "tmp",
  "dist",
  "dist-cli",
  "dist-node",
  "dist-ssr",
  "ts-dist",
  "out",
  ".turbo",
  ".husky",
  ".typecheck-profiles",
  ".serena",
  ".omo",
  "target",
  ".scripts",
  ".cache",
  ".bun-cache",
  ".direnv",
  "logs",
  "legal-drafts-private",
])

const EXCLUDED_REL_PREFIXES = [
  "result/",
  "refs/",
  "artifacts/",
  "installer/app/",
  "installer/dist/",
  "installer/.deps-download/",
  "installer/.electron-download/",
  "installer/deps/",
  "packages/desktop/resources/icons/",
]

const EXCLUDED_ROOT_FILES = new Set([
  "opencode.json",
  "opencode-dev",
  "RELEASE_REVIEW.md",
  "Session.vim",
  "a.out",
])

function shouldExcludeDir(relPosix: string, dirName: string) {
  if (EXCLUDED_DIR_NAMES.has(dirName)) return true
  const withSlash = `${relPosix}/`
  return EXCLUDED_REL_PREFIXES.some((prefix) => withSlash.startsWith(prefix))
}

function shouldExcludeFile(relPosix: string, fileName: string) {
  if (!relPosix.includes("/") && EXCLUDED_ROOT_FILES.has(fileName)) return true
  if (fileName === ".DS_Store" || fileName === ".env" || fileName === ".env.local" || fileName.endsWith("~")) {
    return true
  }
  if (
    /\.(?:log|db|db-shm|db-wal|sqlite|zip|bun-build|tsbuildinfo|suo|sln|exe|asar)$/i.test(fileName)
  ) {
    return true
  }
  if (relPosix.startsWith("packages/desktop/resources/opencode-cli")) return true
  if (relPosix.startsWith("packages/desktop/resources/") && relPosix.endsWith(".metainfo.xml")) return true
  return false
}

async function collectCleanSourceFiles() {
  const collected: string[] = []

  async function walk(relPosix: string) {
    const abs = relPosix ? path.join(root, ...relPosix.split("/")) : root
    const entries = await readdir(abs, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const childRel = relPosix ? `${relPosix}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (shouldExcludeDir(childRel, entry.name)) continue
        await walk(childRel)
      } else if (entry.isFile()) {
        if (shouldExcludeFile(childRel, entry.name)) continue
        collected.push(childRel)
      }
    }
  }

  await walk("")
  return collected
}

async function buildSourceArchive(destZip: string, archivePrefix: string) {
  const files = await collectCleanSourceFiles()
  if (files.length < 100) {
    throw new Error(`Expected full repository source tree, found only ${files.length} files`)
  }

  const requiredMarkers = [
    "package.json",
    "VERSION",
    "script/build-installer.ts",
    "script/release-assets.ts",
    "installer/setup/Program.cs",
    "installer/setup/MainWindow.cs",
    "packages/util/src/crimecode-discord-auth.ts",
    "packages/cli/src/services/discord-gate.ts",
    "packages/app/src/crimecode-discord-gate.tsx",
  ]
  const fileSet = new Set(files)
  for (const marker of requiredMarkers) {
    if (!fileSet.has(marker)) {
      throw new Error(`Source archive manifest is missing required file: ${marker}`)
    }
  }

  const manifestFile = path.join(os.tmpdir(), `crimecode-src-manifest-${process.pid}-${Date.now()}.txt`)
  await Bun.write(manifestFile, files.join("\n"))

  try {
    await rm(destZip, { force: true })
    const psZip = [
      "$ErrorActionPreference = 'Stop';",
      "Add-Type -AssemblyName System.IO.Compression;",
      "Add-Type -AssemblyName System.IO.Compression.FileSystem;",
      `$rootDir = '${root.replace(/'/g, "''")}';`,
      `$manifest = '${manifestFile.replace(/'/g, "''")}';`,
      `$dest = '${destZip.replace(/'/g, "''")}';`,
      `$prefix = '${archivePrefix.replace(/'/g, "''")}';`,
      "$lines = [System.IO.File]::ReadAllLines($manifest, [System.Text.Encoding]::UTF8);",
      "$stream = [System.IO.File]::Open($dest, [System.IO.FileMode]::Create, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None);",
      "try {",
      "  $archive = New-Object System.IO.Compression.ZipArchive($stream, [System.IO.Compression.ZipArchiveMode]::Create, $false);",
      "  try {",
      "    foreach ($rel in $lines) {",
      "      if ([string]::IsNullOrWhiteSpace($rel)) { continue }",
      "      $srcPath = [System.IO.Path]::Combine($rootDir, ($rel -replace '/', '\\'));",
      "      $entryName = $prefix + '/' + $rel;",
      "      [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $srcPath, $entryName, [System.IO.Compression.CompressionLevel]::Optimal);",
      "    }",
      "  } finally { $archive.Dispose() }",
      "} finally { $stream.Dispose() }",
    ].join(" ")

    await $`powershell -NoProfile -ExecutionPolicy Bypass -Command ${psZip}`
  } finally {
    await rm(manifestFile, { force: true })
  }

  await requireFile(destZip, "source archive", 1024 * 1024)
  return files.length
}

const cli = (await exists(cliCandidates[0])) ? cliCandidates[0] : cliCandidates[1]

await requireFile(installer, "installer", 50 * 1024 * 1024)
await requireFile(cli, "standalone CLI", 20 * 1024 * 1024)
await requireFile(installScript, "CLI install script", 1024)

if (process.platform !== "win32") throw new Error("release-assets.ts runs on Windows")
const probe = Bun.spawnSync([path.resolve(cli), "--version"])
if (probe.exitCode !== 0) {
  throw new Error(`crimecode.exe --version failed: ${probe.stderr.toString().trim() || `exit ${probe.exitCode}`}`)
}
const reported = probe.stdout.toString().trim()
if (reported !== `crimecode v${version}`) {
  throw new Error(`crimecode.exe --version reported ${JSON.stringify(reported)}, expected "crimecode v${version}"`)
}

await rm(release, { recursive: true, force: true })
await mkdir(release, { recursive: true })

await copyFile(installer, path.join(release, installerName))
await copyFile(cli, path.join(release, cliName))
await copyFile(installScript, path.join(release, "install-cli.ps1"))
const archivedCount = await buildSourceArchive(path.join(release, sourceName), `CrimeCode-${version}`)

const installerSha = await sha256(path.join(release, installerName))
const cliSha = await sha256(path.join(release, cliName))

await Bun.write(
  path.join(release, "update.json"),
  JSON.stringify({ version, url: updateUrl, sha256: installerSha, notes: "" }, null, 2) + "\n",
)
await Bun.write(
  path.join(release, "cli.json"),
  JSON.stringify(
    {
      version,
      assets: {
        "win32-x64": {
          url: `https://github.com/${repository}/releases/download/${tag}/${cliName}`,
          sha256: cliSha,
        },
      },
    },
    null,
    2,
  ) + "\n",
)

const names = (await readdir(release, { withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name !== "SHA256SUMS")
  .map((entry) => entry.name)
  .sort()
const sums = await Promise.all(names.map(async (name) => `${await sha256(path.join(release, name))}  ${name}`))
await Bun.write(path.join(release, "SHA256SUMS"), sums.join("\n") + "\n")

const update = (await Bun.file(path.join(release, "update.json")).json()) as {
  version?: string
  url?: string
  sha256?: string
}
if (update.version !== version) throw new Error("update.json has the wrong version")
if (update.url !== updateUrl) throw new Error("update.json has the wrong url")
if (update.sha256 !== installerSha) throw new Error("update.json has the wrong installer sha256")

const manifest = (await Bun.file(path.join(release, "cli.json")).json()) as {
  version?: string
  assets?: Record<string, { url?: string; sha256?: string }>
}
if (manifest.version !== version) throw new Error("cli.json has the wrong version")
if (manifest.assets?.["win32-x64"]?.sha256 !== cliSha) throw new Error("cli.json has the wrong CLI sha256")
if (!manifest.assets?.["win32-x64"]?.url?.endsWith(`/${tag}/${cliName}`)) {
  throw new Error("cli.json has the wrong CLI url")
}

console.log(`release assets for CrimeCode ${version} (${tag}) [${archivedCount} source files archived]:`)
for (const line of sums) {
  const [hash, name] = line.split("  ")
  const size = (await stat(path.join(release, name!))).size
  console.log(`  ${name}  ${(size / 1024 / 1024).toFixed(1)} MB  ${hash!.slice(0, 12)}…`)
}
