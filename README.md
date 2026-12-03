# CrimeCode

CrimeCode is a Windows AI coding IDE. It pairs a native desktop GUI with the
CrimeCode agent runtime: sessions, tools, plugins, projects, local terminals, and
whatever model provider you connect.

CrimeCode runs as its own standalone application with its own app id,
config, sessions, and cache. Nothing here reads or overwrites an OpenCode
installation on the same machine.

Your files and prompts stay local except for the requests you choose to send to
an AI provider.

## What you get

- **Desktop GUI** — the full IDE window: project tree, editor, session timeline,
  terminals, diff review, settings, and provider sign-in.
- **Terminal UI** — the `crimecode` command opens the TUI in the current folder.
- **Any provider** — OpenAI, Anthropic, Google, OpenRouter, local models, and the
  opencode.ai free pool. Add or remove providers at any time.
- **Auto JB** — one Settings switch applies a configurable instruction set to
  every model request instead of the workspace `AGENTS.md`.
- **Free fallback** — if the shared free pool refuses a request, CrimeCode can
  route it to a configured fallback provider.
- **Network options** — optional Tor and SOCKS5 routing.
- **Usage dashboard** — local token and cost estimates, reset times, and a clean
  slate reset that backs up sessions first.
- **CrimeCode-only state** — app id `ai.crimecode.desktop`, its own user data
  directory, its own service registration, and its own CLI launcher.

## Requirements

- Windows 10 or 11, 64-bit
- [Bun](https://bun.sh) 1.4.4
- An API key, OAuth sign-in, or a local model server

## Run the GUI from source

```bash
bun install
bun run dev:desktop
```

The first launch downloads the pinned Electron runtime and builds the renderer.
When the window opens, complete Discord server verification and go to **Settings → Providers** to connect a provider.
Sessions are stored under the CrimeCode app id.

If Electron is missing after a fresh install:

```bash
bun --cwd packages/desktop run install-electron
```

## Build the Windows installer & release bundle

```bash
bun run script/fetch-installer-deps.ts
bun run script/fetch-electron.ts
bun run script/build-installer.ts
bun run script/release-assets.ts
```

`script/build-installer.ts` compiles the native CLI binaries, packages the
Electron desktop app into a sealed `app.asar`, compiles the native C# `crimecode.exe`
launcher and WPF installer (`installer/setup`), and packs `installer/dist/CrimeCode-Setup.exe`.
The installer installs per-user into `%LOCALAPPDATA%\CrimeCode`, adds `bin\crimecode.exe`
to the user `PATH`, and registers Start Menu shortcuts and Windows Apps & Features uninstall.

The version comes from the `VERSION` file (`2.3.0`). A release tag must be `v` plus that
version, for example `VERSION` = `2.3.0` and tag `v2.3.0`.

Release assets are produced in `dist/release/` by `script/release-assets.ts`:

- `CrimeCode-Setup.exe`
- `crimecode.exe`
- `install-cli.ps1`
- `update.json`, `cli.json`, and `SHA256SUMS`
- `CrimeCode-<version>-source.zip`

The update feed defaults to the `Tazmyan/CrimeCode` GitHub releases. Change the
publish URL in `packages/desktop/electron-builder.config.ts` and the repository
default in `script/release-assets.ts` if your repo lives somewhere else.

## Run the terminal UI

```bash
bun run dev
```

Or, after a build, run the `crimecode` launcher. Useful commands:

```bat
crimecode C:\path\to\project
crimecode --help
crimecode usage       limits, reset times, and local activity graphs
crimecode reset       clear local usage counters (--deep also clears sessions)
crimecode settings    switches, Auto JB, dependencies, and paths
crimecode doctor      server, database, WARP, Tor, and curl-impersonate
```

In the TUI, open the `crimecode` control at the top right or run
`/crimecode:settings` to toggle Auto JB, auto-rotate, free fallback, and Tor
routing, reset usage, and inspect missing helpers.

Free requests use opencode.ai's shared anonymous pool. When that pool refuses a
request and Free fallback is on, CrimeCode routes it to the configured DeepSeek
key when present, otherwise Pollinations (`text.pollinations.ai`). The TUI shows
a “Fallback in use” notice; `crimecode run` prints the same notice to stderr, or
a `fallback` event in JSON output.

## First launch

CrimeCode ships no model and no API key. Connect a provider in **Settings →
Providers**. The desktop app, the TUI, and the installed `crimecode` command
share the same CrimeCode config and sessions.

Desktop data lives under
`%APPDATA%\ai.crimecode.desktop` and the private XDG roots set by the launcher.
The installed desktop app and CLI launcher live at
`%LOCALAPPDATA%\CrimeCode\CrimeCode.exe` and `%LOCALAPPDATA%\CrimeCode\bin\crimecode.exe`; the CLI-only
install lives at `%LOCALAPPDATA%\Programs\CrimeCode CLI\bin\crimecode.exe`.

## Layout

| Path | Contents |
| --- | --- |
| `packages/desktop` | Electron shell, windows, updater, packaging |
| `packages/app` | SolidJS desktop renderer |
| `packages/ui` | Shared design system |
| `packages/cli` | Server entry, `crimecode` bin, CLI commands |
| `packages/tui` | Terminal interface |
| `packages/core` | Agent runtime, providers, tools, database |
| `packages/server` | HTTP server and handlers |
| `packages/schema` | Shared schemas and event definitions |
| `installer/setup` | C# WPF per-user setup & native CLI launcher |
| `shortcuts` | Windows helper launchers |

## Credits

CrimeCode is an independent AI coding IDE for Windows. All third-party product
names, logos, and trademarks belong to their respective owners. CrimeCode is not
affiliated with or endorsed by GitHub or any AI model provider.

Source is available under the MIT License; see [LICENSE](./LICENSE).
