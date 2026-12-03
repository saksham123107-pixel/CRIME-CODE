import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {
  type AccountSwitchEvent,
  createAndSwitch,
  createBatch,
  markExhaustedAndSwitch,
  onAccountSwitched,
  recordUsage,
  resetCacheForTesting,
  snapshot,
  switchTo,
} from "../src/crimecode-accounts.js"

describe("CrimecodeAccounts multi-ID pool", () => {
  let tempDir = ""
  const prevXdg = process.env.XDG_DATA_HOME
  const prevBudget = process.env.CRIMECODE_ACCOUNT_REQUEST_BUDGET

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "crimecode-accounts-test-"))
    process.env.XDG_DATA_HOME = tempDir
    process.env.CRIMECODE_ACCOUNT_REQUEST_BUDGET = "10"
    resetCacheForTesting()
  })

  afterEach(() => {
    resetCacheForTesting()
    if (prevXdg === undefined) delete process.env.XDG_DATA_HOME
    else process.env.XDG_DATA_HOME = prevXdg
    if (prevBudget === undefined) delete process.env.CRIMECODE_ACCOUNT_REQUEST_BUDGET
    else process.env.CRIMECODE_ACCOUNT_REQUEST_BUDGET = prevBudget
    try {
      fs.rmSync(tempDir, { recursive: true, force: true })
    } catch {}
  })

  test("pressing Usage reset creates a new account instead of overwriting old accounts", () => {
    const initial = snapshot()
    expect(initial.total).toBe(1)
    expect(initial.active.label).toBe("User 1")
    expect(initial.active.availablePercent).toBe(100)

    const firstReset = createAndSwitch("manual_reset")
    expect(firstReset.created).toBe(true)
    expect(firstReset.previous.label).toBe("User 1")
    expect(firstReset.account.label).toBe("User 2")
    expect(firstReset.account.availablePercent).toBe(100)
    expect(firstReset.totalAccounts).toBe(2)

    const after = snapshot()
    expect(after.accounts.map((a) => a.label)).toEqual(["User 1", "User 2"])
    expect(after.active.id).toBe("user-2")
    expect(after.accounts[0]?.tlsProfile).not.toBe(after.accounts[1]?.tlsProfile)
  })

  test("supports 200+ simultaneous IDs without deleting any account", () => {
    const batch = createBatch(199, false)
    expect(batch.added).toBe(199)
    expect(batch.snapshot.total).toBe(200)
    expect(batch.snapshot.accounts[0]?.label).toBe("User 1")
    expect(batch.snapshot.accounts[199]?.label).toBe("User 200")

    const switched = switchTo("user-150")
    expect(switched?.label).toBe("User 150")
    expect(switched?.availablePercent).toBe(100)
    expect(snapshot().total).toBe(200)
  })

  test("automatically switches from User 1 (10% available) to User 2 (100%) when limit reaches <= 10%", () => {
    createBatch(1, false) // Ensure User 1 and User 2 exist; User 1 stays active
    expect(snapshot().active.label).toBe("User 1")

    const events: AccountSwitchEvent[] = []
    const off = onAccountSwitched((ev) => events.push(ev))
    try {
      // Budget is 10 requests -> 8 requests = 80% used (20% available) -> stays on User 1
      const step1 = recordUsage({ requests: 8 })
      expect(step1.switched).toBeUndefined()
      expect(step1.active.label).toBe("User 1")
      expect(step1.active.availablePercent).toBe(20)

      // 9th request -> 90% used = 10% available -> auto-switches to User 2 (100%)!
      const step2 = recordUsage({ requests: 1 })
      expect(step2.switched).toBeDefined()
      expect(step2.switched?.from.label).toBe("User 1")
      expect(step2.switched?.from.availablePercent).toBe(10)
      expect(step2.switched?.to.label).toBe("User 2")
      expect(step2.switched?.to.availablePercent).toBe(100)
      expect(step2.switched?.message).toBe("User 1: 10% available — Switching to User 2 (100%)")
      expect(step2.active.label).toBe("User 2")
      expect(step2.active.availablePercent).toBe(100)
      expect(events).toHaveLength(1)
    } finally {
      off()
    }
  })

  test("auto-provisions User 2 (100%) on quota exhaustion even when only User 1 existed", () => {
    expect(snapshot().total).toBe(1)
    const result = markExhaustedAndSwitch(3600_000)
    expect(result.switched?.created).toBe(true)
    expect(result.switched?.from.label).toBe("User 1")
    expect(result.switched?.from.availablePercent).toBe(0)
    expect(result.switched?.to.label).toBe("User 2")
    expect(result.switched?.to.availablePercent).toBe(100)
    expect(snapshot().total).toBe(2)
  })
})
