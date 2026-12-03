import { EOL } from "node:os"
import { Effect } from "effect"
import { PluginMarketplace } from "@opencode/util/plugin-marketplace"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"

export function formatAvailable(plugins: readonly PluginMarketplace.AvailablePlugin[]) {
  if (plugins.length === 0) return "No matching plugins."
  const rows = plugins.map((plugin) => [
    PluginMarketplace.qualified(plugin),
    plugin.version ?? "-",
    plugin.installed ? "installed" : "available",
    plugin.description ?? plugin.source,
  ])
  const table = [["PLUGIN", "VERSION", "STATUS", "DESCRIPTION"], ...rows]
  const widths = [0, 1, 2].map((index) => Math.max(...table.map((row) => row[index].length)))
  return table
    .map((row) => `${row[0].padEnd(widths[0])}  ${row[1].padEnd(widths[1])}  ${row[2].padEnd(widths[2])}  ${row[3]}`)
    .join(EOL)
}

export default Runtime.handler(
  Commands.commands.plugin.commands.search,
  Effect.fn("cli.plugin.search")(function* (input) {
    const available = yield* Effect.promise(() => PluginMarketplace.listAvailable())
    const query = input.query?.trim().toLowerCase()
    const filtered = query
      ? available.filter((plugin) =>
          [plugin.name, plugin.marketplace, plugin.description ?? "", ...plugin.tags]
            .join(" ")
            .toLowerCase()
            .includes(query),
        )
      : available
    process.stdout.write(formatAvailable(filtered) + EOL)
  }),
)
