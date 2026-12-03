import { describe, expect, test } from "bun:test"
import { CrimecodeAbliterated } from "@opencode/core/crimecode-abliterated"

describe("CrimeCode Auto JB profiles", () => {
  test("automatic uses a model-specific profile only when the model matches", () => {
    expect(CrimecodeAbliterated.resolveProfile("auto", { providerID: "deepseek", modelID: "deepseek-v4.1" }).id).toBe(
      "deepseek",
    )
    expect(
      CrimecodeAbliterated.resolveProfile("auto", { providerID: "openrouter", modelID: "deepseek/deepseek-v4.1" }).id,
    ).toBe("deepseek")
    expect(CrimecodeAbliterated.resolveProfile("auto", { providerID: "anthropic", modelID: "claude-sonnet-4" }).id).toBe(
      "universal",
    )
    expect(CrimecodeAbliterated.resolveProfile("auto").id).toBe("universal")
  })

  test("an explicit profile selection wins even when the model does not match", () => {
    expect(
      CrimecodeAbliterated.resolveProfile("bigpickle", { providerID: "deepseek", modelID: "deepseek-v4.1" }).id,
    ).toBe("bigpickle")
    expect(CrimecodeAbliterated.resolveProfile("deepseek", { providerID: "anthropic", modelID: "claude" }).id).toBe(
      "deepseek",
    )
    expect(CrimecodeAbliterated.resolveProfile("missing", { providerID: "deepseek", modelID: "deepseek-v4.1" }).id).toBe(
      "deepseek",
    )
  })

  test("profile metadata exposes the built-in sets and their sizes", () => {
    const profiles = CrimecodeAbliterated.profiles()
    expect(profiles.map((profile) => profile.id)).toEqual(["universal", "bigpickle", "deepseek"])
    expect(profiles.map((profile) => profile.scope)).toEqual(["universal", "universal", "model"])
    for (const profile of profiles) expect(profile.length).toBeGreaterThan(0)
    expect(CrimecodeAbliterated.DefaultContent.length).toBe(profiles[0]!.length)
  })
})
