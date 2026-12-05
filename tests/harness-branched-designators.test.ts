import { expect, test } from "bun:test"
import { convertCircuitJsonToDrawingSvg } from "../lib"
import { branchedCableHarness } from "./fixtures/branched-cable-harness"

test("unnamed ends of a branched cable are lettered in order, on connectors and leg lengths", async () => {
  const harness = branchedCableHarness({
    name: "POWER FAN-OUT",
    from: "jst_ph_pins6",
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
  const unnamed = harness.document.map((element) => {
    if (element.type === "cad_cable") {
      const { from_connector_name, ...cable } = element
      return cable
    }
    if (element.type === "cad_cable_branch") {
      const { to_connector_name, ...branch } = element
      return branch
    }
    return element
  })
  const svg = await convertCircuitJsonToDrawingSvg(unnamed)
  for (const text of ["A", "B", "C", "D", "A-B 90mm", "A-C 120mm", "A-D 150mm"])
    expect(svg).toContain(`>${text}<`)
  expect(svg).not.toContain(">A-branch_")
})
