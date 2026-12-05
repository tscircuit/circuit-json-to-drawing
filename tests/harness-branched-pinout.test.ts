import { expect, test } from "bun:test"
import "bun-match-svg"
import { convertCircuitJsonToDrawingSvg } from "../lib"
import { branchedCableHarness } from "./fixtures/branched-cable-harness"

test("wires are sorted into branch order before the legs separate, so legs never cross", async () => {
  const harness = branchedCableHarness({
    name: "UART + I2C SPLIT",
    from: "jst_sh_pins6",
    legs: [
      { name: "P2", connector: "jst_ph_pins3", length: 80, tolerance: 3 },
      { name: "P3", connector: "jst_ph_pins3", length: 80, tolerance: 3 },
    ],
    // Alternate from-connector pins go to alternate branches.
    wires: [
      [1, 0, 1, "GND", "Black"],
      [2, 1, 1, "GND", "Black"],
      [3, 0, 2, "TX", "Yellow"],
      [4, 1, 2, "SDA", "Blue"],
      [5, 0, 3, "RX", "Green"],
      [6, 1, 3, "SCL", "White"],
    ],
  })
  const svg = await convertCircuitJsonToDrawingSvg(harness.document)
  expect(svg).toContain('data-harness-branches="2"')
  expect(svg.split(">80±3mm<")).toHaveLength(3)
  // Each wire's black stroke: after its last bend before the right-hand
  // connectors, the upper branch's wires are all above the lower branch's.
  const view = svg.slice(svg.indexOf("data-harness-branches"))
  const legY = [
    ...view.matchAll(/<path d="([^"]+)" fill="none" stroke="black"/g),
  ]
    .map((match) => match[1]!.split(/[ML]/).filter(Boolean))
    .map((points) => Number(points[points.length - 3]!.trim().split(" ")[1]))
  expect(legY).toHaveLength(6)
  const sorted = [...legY].sort((a, b) => a - b)
  // Three legs' worth of wires sit together above a clear gap.
  expect(sorted[3]! - sorted[2]!).toBeGreaterThan(8)
  await expect(svg).toMatchSvgSnapshot(import.meta.path)
})
