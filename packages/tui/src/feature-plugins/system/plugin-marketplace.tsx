import { Plugin } from "@opencode/plugin/tui"
import { PluginMarketplace } from "@opencode/util/plugin-marketplace"
import { createMemo, createResource, createSignal, onMount, Show } from "solid-js"
import { Spinner } from "../../component/spinner"
import { DialogSelect, type DialogSelectOption } from "../../ui/dialog-select"
import { useDialog } from "../../ui/dialog"
import { errorMessage } from "../../util/error"

const id = "opencode.plugin-marketplace"

type Row = {
  readonly key: string
  readonly name: string
  readonly marketplace: string
  readonly description?: string
  readonly version?: string
  readonly installed: boolean
  readonly source: string
}

export function PluginMarketplaceDialog(props: { context: Plugin.Context }) {
  const dialog = useDialog()
  const [revision, setRevision] = createSignal(0)
  const [busy, setBusy] = createSignal<string>()
  const [installedOnly, setInstalledOnly] = createSignal(false)
  const refresh = () => setRevision((value) => value + 1)

  const [plugins] = createResource(revision, () => PluginMarketplace.listAvailable())
  const [installed] = createResource(revision, () => PluginMarketplace.listInstalled())
  const [marketplaces] = createResource(revision, () => PluginMarketplace.listMarketplaces())

  onMount(() => dialog.setSize("large"))

  const rows = createMemo<Row[]>(() => {
    const available = plugins() ?? []
    const records = installed() ?? []
    const seen = new Set(available.map((plugin) => PluginMarketplace.qualified(plugin)))
    const catalog = available.map(
      (plugin): Row => ({
        key: PluginMarketplace.qualified(plugin),
        name: plugin.name,
        marketplace: plugin.marketplace,
        description: plugin.description,
        version: plugin.version,
        installed: plugin.installed,
        source: plugin.source,
      }),
    )
    const orphaned = records
      .filter((record) => !seen.has(PluginMarketplace.qualified(record)))
      .map(
        (record): Row => ({
          key: PluginMarketplace.qualified(record),
          name: record.name,
          marketplace: record.marketplace,
          description: record.description,
          version: record.version,
          installed: true,
          source: record.source,
        }),
      )
    return [...catalog, ...orphaned]
  })

  const visible = createMemo(() => (installedOnly() ? rows().filter((row) => row.installed) : rows()))

  const options = createMemo(() =>
    visible().map(
      (row): DialogSelectOption<string> => ({
        title: `${row.name}@${row.marketplace}`,
        value: row.key,
        category: row.marketplace,
        searchText: [row.name, row.marketplace, row.description ?? "", row.source].join(" "),
        footer: busy() === row.key ? "working" : row.installed ? "installed" : (row.version ?? "available"),
        footerColor: row.installed ? props.context.theme.text.feedback.success.base : props.context.theme.text.muted,
        gutter: busy() === row.key ? (color) => <Spinner color={color} /> : undefined,
      }),
    ),
  )

  const toast = (message: string, variant: "info" | "error" = "info") =>
    props.context.ui.toast.show({ variant, message })

  const run = (key: string, action: () => Promise<void>) => {
    if (busy()) return
    setBusy(key)
    action()
      .then(() => refresh())
      .catch((cause) => toast(errorMessage(cause), "error"))
      .finally(() => setBusy())
  }

  const toggle = (row: Row | undefined) => {
    if (!row) return
    if (row.installed) {
      run(row.key, async () => {
        await PluginMarketplace.removePlugin(row.key)
        toast(`Uninstalled ${row.key}`)
      })
      return
    }
    run(row.key, async () => {
      const record = await PluginMarketplace.installPlugin(row.key)
      toast(`Installed ${PluginMarketplace.qualified(record)}`)
    })
  }

  const addMarketplace = () => {
    void props.context.ui.dialog
      .prompt({
        title: "Add marketplace",
        placeholder: "Path, Git URL, or marketplace.json URL",
      })
      .then((source) => {
        if (!source?.trim()) return
        run("marketplace:add", async () => {
          const record = await PluginMarketplace.registerMarketplace(source)
          toast(`Registered ${record.name}`)
        })
      })
  }

  const removeMarketplace = () => {
    const entries = marketplaces() ?? []
    if (entries.length === 0) {
      toast("No marketplaces are registered")
      return
    }
    void props.context.ui.dialog
      .select({
        title: "Remove marketplace",
        options: entries.map((entry) => ({
          title: entry.name,
          value: entry.name,
          description: `${entry.manifest?.plugins.length ?? 0} plugins`,
        })),
      })
      .then((name) => {
        if (!name) return
        run("marketplace:remove", async () => {
          await PluginMarketplace.removeMarketplace(name)
          toast(`Unregistered ${name}`)
        })
      })
  }

  const refreshCatalog = () => {
    run("marketplace:refresh", async () => {
      const entries = await PluginMarketplace.refreshMarketplaces()
      const failed = entries.filter((entry) => entry.error)
      toast(failed.length ? `${failed.length} marketplace(s) failed to refresh` : "Marketplaces refreshed")
    })
  }

  return (
    <box>
      <Show when={!plugins.loading} fallback={<text>Loading marketplaces…</text>}>
        <DialogSelect
          title="Plugin marketplace"
          description={`${marketplaces()?.length ?? 0} marketplace(s) · enter to install or uninstall`}
          placeholder="Search plugins"
          options={options()}
          locked={busy() !== undefined}
          preserveSelection={true}
          emptyView={
            <box>
              <text>No plugins found.</text>
              <text>Add a marketplace with ctrl+n.</text>
            </box>
          }
          bindings={[
            {
              bind: "ctrl+i",
              title: "Toggle installed only",
              group: "Plugins",
              run: () => setInstalledOnly((value) => !value),
            },
          ]}
          footerHints={[
            { title: "add marketplace", label: "ctrl+n" },
            { title: `${installedOnly() ? "show all" : "installed only"}`, label: "ctrl+i" },
          ]}
          onSelect={(option) => toggle(rows().find((row) => row.key === option.value))}
          actions={[
            {
              title: "add marketplace",
              command: "dialog.plugin.marketplace.add",
              selection: "none",
              disabled: busy() !== undefined,
              onTrigger: addMarketplace,
            },
            {
              title: "remove marketplace",
              command: "dialog.plugin.marketplace.remove",
              selection: "none",
              disabled: busy() !== undefined,
              onTrigger: removeMarketplace,
            },
            {
              title: "refresh catalog",
              command: "dialog.plugin.marketplace.refresh",
              selection: "none",
              disabled: busy() !== undefined,
              onTrigger: refreshCatalog,
            },
            {
              title: (option) =>
                busy() === option?.value
                  ? "working"
                  : option && rows().find((row) => row.key === option.value)?.installed
                    ? "uninstall"
                    : "install",
              command: "dialog.plugin.marketplace.toggle",
              side: "right",
              hidden: !options().length,
              disabled: busy() !== undefined,
              onTrigger: (option) => toggle(rows().find((row) => row.key === option.value)),
            },
          ]}
        />
      </Show>
    </box>
  )
}

export default Plugin.define({
  id,
  setup(context) {
    context.ui.slot({
      append: "app",
      render() {
        context.keymap.layer(() => ({
          mode: "global",
          commands: [
            {
              id: "plugin.marketplace",
              title: "Plugin marketplace",
              group: "System",
              slash: { name: "plugin" },
              palette: true,
              run() {
                context.ui.dialog.show(() => <PluginMarketplaceDialog context={context} />)
              },
            },
          ],
        }))
        return null
      },
    })
  },
})
