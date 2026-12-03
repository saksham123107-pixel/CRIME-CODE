import { EOL } from "node:os"
import { Effect } from "effect"
import { PluginMarketplace } from "@opencode/util/plugin-marketplace"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"

export default Runtime.handler(
  Commands.commands.plugin.commands.install,
  Effect.fn("cli.plugin.install")(function* (input) {
    const installed = yield* Effect.promise(() => PluginMarketplace.installPlugin(input.plugin))
    process.stdout.write(
      [
        `Installed ${PluginMarketplace.qualified(installed)}${installed.version ? ` ${installed.version}` : ""}`,
        `Location: ${installed.path}`,
        "Skills, commands, agents, and MCP servers load on the next server start.",
      ].join(EOL) + EOL,
    )
  }),
)
