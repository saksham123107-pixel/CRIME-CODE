import { EOL } from "node:os"
import { Effect } from "effect"
import { PluginMarketplace } from "@opencode/util/plugin-marketplace"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"

export function formatMarketplaces(marketplaces: readonly PluginMarketplace.RegisteredMarketplace[]) {
  if (marketplaces.length === 0)
    return [
      "No marketplaces registered.",
      "Add one with: crimecode plugin marketplace add <path-or-git-url>",
    ].join(EOL)
  const rows = marketplaces.map((marketplace) => [
    marketplace.name,
    marketplace.manifest ? `${marketplace.manifest.plugins.length} plugins` : (marketplace.error ?? "unavailable"),
    marketplace.source,
  ])
  const table = [["NAME", "PLUGINS", "SOURCE"], ...rows]
  const widths = [0, 1].map((index) => Math.max(...table.map((row) => row[index].length)))
  return table.map((row) => `${row[0].padEnd(widths[0])}  ${row[1].padEnd(widths[1])}  ${row[2]}`).join(EOL)
}

export default Runtime.handler(
  Commands.commands.plugin.commands.marketplace,
  Effect.fn("cli.plugin.marketplace")(function* () {
    const marketplaces = yield* Effect.promise(() => PluginMarketplace.listMarketplaces())
    process.stdout.write(formatMarketplaces(marketplaces) + EOL)
  }),
)
