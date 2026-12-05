import { expect, test } from "bun:test"
import "bun-match-svg"
import { convertCircuitJsonToDrawingSvg } from "../lib"
import { branchedCableHarness } from "./fixtures/branched-cable-harness"

test("three or more legs name the connectors each length runs between", async () => {
  const harness = branchedCableHarness({
    name: "POWER FAN-OUT",
    from: "jst_ph_pins6",
    breakout: { distance: 30 },
    viewHeight: 124,
    legs: [
      { name: "P2", connector: "jst_ph_pins2", length: 90 },
      { name: "P3", connector: "jst_ph_pins2", length: 120 },
      { name: "P4", connector: "jst_ph_pins2", length: 150 },
    ],
    wires: [
      [1, 0, 2, "12V", "Red"],
      [2, 0, 1, "GND", "Black"],
      [3, 1, 2, "12V", "Red"],
      [4, 1, 1, "GND", "Black"],
      [5, 2, 2, "12V", "Red"],
      [6, 2, 1, "GND", "Black"],
    ],
  })
  const svg = await convertCircuitJsonToDrawingSvg(harness.document)
  expect(svg).toContain('data-harness-branches="3"')
  for (const text of ["30mm", "P1-P2 90mm", "P1-P3 120mm", "P1-P4 150mm"])
    expect(svg).toContain(`>${text}<`)
  await expect(svg).toMatchSvgSnapshot(import.meta.path)
})
