import { EOL } from "node:os"
import { Effect } from "effect"
import { PluginMarketplace } from "@opencode/util/plugin-marketplace"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { formatMarketplaces } from "./marketplace"

export default Runtime.handler(
  Commands.commands.plugin.commands.marketplace.commands.refresh,
  Effect.fn("cli.plugin.marketplace.refresh")(function* () {
    const marketplaces = yield* Effect.promise(() => PluginMarketplace.refreshMarketplaces())
    process.stdout.write(formatMarketplaces(marketplaces) + EOL)
  }),
)
