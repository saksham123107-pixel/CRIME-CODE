#!/usr/bin/env bun
// script/build-installer.ts
// Builds the standalone CrimeCode C# WPF Installer:
//   installer/dist/CrimeCode-Setup.exe
//
// Compiles all JS/TS into packaged executables & sealed ASAR archives (zero loose .js/.ts/.vbs/.cmd files):
//   - CrimeCode.exe              (packaged Electron GUI executable + sealed resources/app.asar)
//   - resources/opencode-cli.exe (Bun-compiled native bytecode CLI & server engine)
//   - bin/crimecode.exe          (native x64 C# CLI launcher added to PATH)
//   - CrimeCode-Setup.exe        (C# WPF per-user AppData installer & uninstaller)

import { $ } from "bun"
import { cp, mkdir, readFile, readdir, rm, stat } from "node:fs/promises"
import path from "node:path"

const root = path.resolve(import.meta.dir, "..")
process.chdir(root)

const version = (await readFile(path.join(root, "VERSION"), "utf8")).trim()
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error(`VERSION must be semver-like, got ${version}`)
}

async function exists(target: string) {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}

const stage = path.join(root, "installer", "app")
const distDir = path.join(root, "installer", "dist")
await mkdir(distDir, { recursive: true })

async function findElectronRuntime() {
  const candidates = [
    process.env.CRIMECODE_ELECTRON_DIR,
    "installer/deps/electron",
    "packages/desktop/node_modules/electron/dist",
    "node_modules/electron/dist",
  ].filter((dir): dir is string => Boolean(dir))

  for (const dir of candidates) {
    if (await exists(path.join(dir, "electron.exe"))) return path.resolve(root, dir)
  }

  try {
    for (const entry of await readdir(path.join("node_modules", ".bun"))) {
      if (!entry.startsWith("electron@")) continue
      const dir = path.join("node_modules", ".bun", entry, "node_modules", "electron", "dist")
      if (await exists(path.join(dir, "electron.exe"))) return path.resolve(root, dir)
    }
  } catch {}

  return undefined
}

const electronDist = await findElectronRuntime()
if (!electronDist) throw new Error("Electron runtime (electron.exe) not found.")

const bundledCliExe = "packages/cli/dist/cli-windows-x64-baseline/bin/opencode.exe"
const standaloneCliExe = "packages/cli/dist-cli/cli-windows-x64-baseline/bin/opencode.exe"
const forceCliRebuild = process.env.CRIMECODE_FORCE_CLI_REBUILD === "1"

if (forceCliRebuild || !(await exists(bundledCliExe))) {
  console.log(`[0a/5] Compiling bundled desktop CLI v${version} -> ${bundledCliExe} ...`)
  await $`bun run ./script/build.ts --skip-install`
    .cwd(path.join(root, "packages", "cli"))
    .env({
      ...process.env,
      CRIMECODE_RELEASE: "1",
      CRIMECODE_DESKTOP_DISTRIBUTION: "1",
      OPENCODE_CHANNEL: "prod",
      OPENCODE_VERSION: version,
      OPENCODE_TARGET: "windows-x64-baseline",
    })
}

if (
  process.env.CRIMECODE_SKIP_STANDALONE_CLI !== "1" &&
  (forceCliRebuild || !(await exists(standaloneCliExe)))
) {
  console.log(`[0b/5] Compiling standalone release CLI v${version} -> ${standaloneCliExe} ...`)
  await $`bun run ./script/build.ts --skip-install --outdir=dist-cli`
    .cwd(path.join(root, "packages", "cli"))
    .env({
      ...process.env,
      CRIMECODE_RELEASE: "1",
      CRIMECODE_CLI_DISTRIBUTION: "1",
      OPENCODE_CHANNEL: "prod",
      OPENCODE_VERSION: version,
      OPENCODE_TARGET: "windows-x64-baseline",
    })
}

const skipDesktopRebuild =
  process.env.CRIMECODE_INSTALLER_STUB_ONLY === "1" && (await exists(path.join(stage, "CrimeCode.exe")))

if (!skipDesktopRebuild) {
  console.log(`[1/5] Building production CrimeCode desktop bundle v${version} (OPENCODE_CHANNEL=prod) ...`)
  const desktopDir = path.join(root, "packages", "desktop")
  const prodEnv = {
    ...process.env,
    OPENCODE_CHANNEL: "prod",
    OPENCODE_VERSION: version,
  }
  delete prodEnv.OPENCODE_TARGET
  await $`bun run ./script/build.ts`.cwd(desktopDir).env(prodEnv)

  console.log("[2/5] Packaging desktop JS/TS into CrimeCode.exe + sealed app.asar ...")
  await rm(path.join(desktopDir, "dist"), { recursive: true, force: true })
  await $`bun x electron-builder --win --x64 --dir --publish never --config electron-builder.config.ts -c.electronDist=${electronDist}`
    .cwd(desktopDir)
    .env(prodEnv)

  const winUnpacked = path.join(desktopDir, "dist", "win-unpacked")
  if (!(await exists(path.join(winUnpacked, "CrimeCode.exe")))) {
    throw new Error(`Expected packaged CrimeCode.exe in ${winUnpacked}`)
  }

  await rm(stage, { recursive: true, force: true })
  await cp(winUnpacked, stage, { recursive: true })
  await Bun.write(
    path.join(stage, "resources", "app-update.yml"),
    [
      "provider: generic",
      "url: https://github.com/Tazmyan/CrimeCode/releases/latest/download/",
      "channel: latest",
      "updaterCacheDirName: 'opencodedesktop-updater'",
    ].join("\n") + "\n",
  )

  if (await exists("installer/deps/tor/tor.exe")) {
    await mkdir(path.join(stage, "deps", "tor"), { recursive: true })
    await cp("installer/deps/tor", path.join(stage, "deps", "tor"), { recursive: true })
  }
  if (await exists("installer/deps/impersonate/curl-impersonate.exe")) {
    await mkdir(path.join(stage, "deps", "impersonate"), { recursive: true })
    await cp("installer/deps/impersonate", path.join(stage, "deps", "impersonate"), { recursive: true })
  }
} else {
  console.log("[1-2/5] Reusing staged CrimeCode.exe + app.asar + opencode-cli.exe ...")
}

console.log("[3/5] Compiling C# native crimecode.exe CLI launcher & CrimeCode Setup stub ...")
const csc = "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe"
const fw = "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319"
const wpf = path.join(fw, "WPF")
const iconPath = path.join(root, "packages", "desktop", "icons", "prod", "icon.ico")
const manifestPath = path.join(root, "installer", "setup", "app.manifest")
const setupDir = path.join(root, "installer", "setup")

const binDir = path.join(stage, "bin")
await mkdir(binDir, { recursive: true })
const cliWrapperExe = path.join(binDir, "crimecode.exe")

const cliCsc = Bun.spawnSync(
  [
    csc,
    "/nologo",
    "/target:exe",
    "/platform:x64",
    "/optimize+",
    `/out:${cliWrapperExe}`,
    `/win32icon:${iconPath}`,
    path.join(setupDir, "CliLauncher.cs"),
  ],
  { stdout: "inherit", stderr: "inherit" },
)
if (cliCsc.exitCode !== 0) {
  throw new Error(`CliLauncher csc.exe exited with code ${cliCsc.exitCode}`)
}

const stubExe = path.join(distDir, "CrimeCode-Setup-Stub.exe")
const stubCsc = Bun.spawnSync(
  [
    csc,
    "/nologo",
    "/target:winexe",
    "/platform:x64",
    "/optimize+",
    `/out:${stubExe}`,
    `/win32icon:${iconPath}`,
    `/win32manifest:${manifestPath}`,
    `/r:${path.join(wpf, "PresentationFramework.dll")}`,
    `/r:${path.join(wpf, "PresentationCore.dll")}`,
    `/r:${path.join(wpf, "WindowsBase.dll")}`,
    `/r:${path.join(fw, "System.Xaml.dll")}`,
    `/r:${path.join(fw, "System.IO.Compression.dll")}`,
    `/r:${path.join(fw, "System.IO.Compression.FileSystem.dll")}`,
    `/r:${path.join(fw, "System.Windows.Forms.dll")}`,
    `/r:${path.join(fw, "Microsoft.CSharp.dll")}`,
    path.join(setupDir, "PayloadArchive.cs"),
    path.join(setupDir, "InstallerEngine.cs"),
    path.join(setupDir, "InstallerTheme.cs"),
    path.join(setupDir, "MainWindow.cs"),
    path.join(setupDir, "Program.cs"),
  ],
  { stdout: "inherit", stderr: "inherit" },
)
if (stubCsc.exitCode !== 0) {
  throw new Error(`Setup csc.exe exited with code ${stubCsc.exitCode}`)
}

console.log("[4/5] Compressing compiled executables into payload archive ...")
const payloadZip = path.join(distDir, "CrimeCode-Payload.zip")
await rm(payloadZip, { force: true })

const psCompress = [
  "Add-Type -AssemblyName System.IO.Compression.FileSystem;",
  `[System.IO.Compression.ZipFile]::CreateFromDirectory('${stage.replace(/'/g, "''")}', '${payloadZip.replace(/'/g, "''")}', [System.IO.Compression.CompressionLevel]::Fastest, $false)`,
].join(" ")
await $`powershell -NoProfile -ExecutionPolicy Bypass -Command ${psCompress}`

console.log("[5/5] Packing single-file AppData installer -> installer/dist/CrimeCode-Setup.exe ...")
const finalExe = path.join(distDir, "CrimeCode-Setup.exe")
await rm(finalExe, { force: true })

const stubBytes = await Bun.file(stubExe).bytes()
const zipFile = Bun.file(payloadZip)
const zipLength = zipFile.size
const zipOffset = stubBytes.byteLength

const footer = new Uint8Array(24)
const view = new DataView(footer.buffer)
view.setBigInt64(0, BigInt(zipOffset), true)
view.setBigInt64(8, BigInt(zipLength), true)
const magic = new TextEncoder().encode("CCSETUP1")
footer.set(magic, 16)

const sink = Bun.file(finalExe).writer()
await sink.write(stubBytes)
for await (const chunk of zipFile.stream()) {
  await sink.write(chunk)
}
await sink.write(footer)
await sink.end()

await rm(stubExe, { force: true })
await rm(payloadZip, { force: true })

const finalSizeMb = ((await stat(finalExe)).size / (1024 * 1024)).toFixed(1)
console.log(`Done! CrimeCode Setup v${version} written to: ${finalExe} (${finalSizeMb} MB)`)
