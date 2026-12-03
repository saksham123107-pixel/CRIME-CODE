import { EOL } from "node:os"
import { Effect } from "effect"
import { PluginMarketplace } from "@opencode/util/plugin-marketplace"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"

export default Runtime.handler(
  Commands.commands.plugin.commands.marketplace.commands.add,
  Effect.fn("cli.plugin.marketplace.add")(function* (input) {
    const marketplace = yield* Effect.promise(() => PluginMarketplace.registerMarketplace(input.source))
    process.stdout.write(
      [
        `Marketplace "${marketplace.name}" registered from ${marketplace.source}`,
        `${marketplace.manifest?.plugins.length ?? 0} plugin(s) available.`,
        `Install one with: crimecode plugin install <name>@${marketplace.name}`,
      ].join(EOL) + EOL,
    )
  }),
)
