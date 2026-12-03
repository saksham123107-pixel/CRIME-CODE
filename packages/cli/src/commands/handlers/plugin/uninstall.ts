import { EOL } from "node:os"
import { Effect } from "effect"
import { PluginMarketplace } from "@opencode/util/plugin-marketplace"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"

export default Runtime.handler(
  Commands.commands.plugin.commands.uninstall,
  Effect.fn("cli.plugin.uninstall")(function* (input) {
    const removed = yield* Effect.promise(() => PluginMarketplace.removePlugin(input.plugin))
    process.stdout.write(
      removed ? `Uninstalled ${input.plugin}.${EOL}` : `Plugin is not installed: ${input.plugin}${EOL}`,
    )
  }),
)
