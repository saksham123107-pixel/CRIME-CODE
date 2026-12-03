export * as CrimecodeEvent from "./crimecode-event.js"

import { Schema } from "effect"
import { Event } from "./event.js"

// CrimeCode: emitted when opencode.ai refuses a free request and the response
// is served by a fallback provider instead. Ephemeral because the routing
// decision is per-process state, not part of a session's durable log.
export const FallbackUsed = Event.ephemeral({
  type: "crimecode.fallback.used",
  schema: {
    provider: Schema.Literals(["deepseek", "pollinations"]),
    at: Schema.Finite,
  },
})

const AccountEndpoint = Schema.Struct({
  id: Schema.String,
  index: Schema.Finite,
  label: Schema.String,
  availablePercent: Schema.Finite,
})

// CrimeCode: emitted whenever the active account slot switches — either
// automatically when an ID's available limit reaches <= 10% (or 0% on quota
// refusal) or manually via Usage reset / account selector.
export const AccountSwitched = Event.ephemeral({
  type: "crimecode.account.switched",
  schema: {
    from: AccountEndpoint,
    to: AccountEndpoint,
    reason: Schema.Literals(["low_limit", "limit_reached", "manual_reset", "manual_switch"]),
    created: Schema.Boolean,
    totalAccounts: Schema.Finite,
    message: Schema.String,
    at: Schema.Finite,
  },
})

export const Definitions = Event.inventory(FallbackUsed, AccountSwitched)
