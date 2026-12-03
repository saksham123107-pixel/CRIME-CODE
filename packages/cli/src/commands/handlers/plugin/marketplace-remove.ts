import { EOL } from "node:os"
import { Effect } from "effect"
import { PluginMarketplace } from "@opencode/util/plugin-marketplace"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"

export default Runtime.handler(
  Commands.commands.plugin.commands.marketplace.commands.remove,
  Effect.fn("cli.plugin.marketplace.remove")(function* (input) {
    const removed = yield* Effect.promise(() => PluginMarketplace.removeMarketplace(input.name))
    process.stdout.write(
      removed
        ? `Marketplace "${input.name}" unregistered. Installed plugins stay until uninstalled.${EOL}`
        : `Marketplace "${input.name}" is not registered.${EOL}`,
    )
  }),
)
