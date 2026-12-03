export * as DesktopInitialization from "./desktop-initialization"

import { app } from "electron"
import { Context, Effect, Layer } from "effect"
import { DesktopLogging } from "../native/logging"
import { marks } from "./marks"
import {
  loadProxyEnvironment,
  preferApplicationEnvironment,
  prepareApplicationEnvironment,
  prepareDesktop,
} from "./environment"

export interface Interface {
  readonly version: string
}

export class Service extends Context.Service<Service, Interface>()("opencode/desktop/DesktopInitialization") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const logging = yield* DesktopLogging.Service
    yield* preferApplicationEnvironment
    // System certificates and proxy serve later network work; only start Chromium packet netLog
    // when CRIMECODE_DIAG=1 so normal runs don't stream every IPC/HTTP frame to disk.
    yield* Effect.forkScoped(
      (process.platform === "win32" ? loadProxyEnvironment : prepareApplicationEnvironment).pipe(
        Effect.andThen(process.env.CRIMECODE_DIAG === "1" ? logging.startNetwork : Effect.void),
      ),
    )
    yield* Effect.promise(() => app.whenReady())
    yield* prepareDesktop
    marks.init = Date.now()

    return Service.of({
      version: app.getVersion(),
    })
  }),
)
