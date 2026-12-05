import { expect, test } from "bun:test"
import "bun-match-svg"
import { convertCircuitJsonToDrawingSvg } from "../lib"
import { branchedCableHarness } from "./fixtures/branched-cable-harness"

test("a branched cable draws a trunk, a breakout and one dimensioned leg per branch connector", async () => {
  const harness = branchedCableHarness({
    name: "SENSOR SPLIT",
    from: "jst_sh_pins6",
    breakout: { distance: 40, tolerance: 5 },
    legs: [
      { name: "P2", connector: "jst_ph_pins3", length: 100, tolerance: 5 },
      { name: "P3", connector: "jst_ph_pins3", length: 150, tolerance: 5 },
    ],
    wires: [
      [1, 0, 3, "3V3", "Red"],
      [2, 0, 2, "GND", "Black"],
      [3, 0, 1, "S1", "Yellow"],
      [4, 1, 3, "3V3", "Red"],
      [5, 1, 2, "GND", "Black"],
      [6, 1, 1, "S2", "Green"],
    ],
    parts: {
      rows: [
        ["28 AWG wire, 100 mm", 3],
        ["28 AWG wire, 150 mm", 3],
        ["JST SH housing, 6 position", 1],
        ["JST SH crimp contact", 6],
        ["JST PH housing, 3 position", 2],
        ["JST PH crimp contact", 6],
      ],
      from: ["3", "4"],
      wires: ["1", "2"],
      legs: [
        ["5", "6"],
        ["5", "6"],
      ],
    },
  })
  const svg = await convertCircuitJsonToDrawingSvg(harness.document)
  expect(svg).toContain('data-harness-branches="2"')
  // Every stated length is drawn once, as stated: nothing is subtracted.
  for (const text of ["40±5mm", "100±5mm", "150±5mm"])
    expect(svg.split(`>${text}<`)).toHaveLength(2)
  expect(svg.match(/data-drawing-balloon-id/g)).toHaveLength(4)
  expect(svg).not.toContain("<image")

  const replace = (record: object, change: object) =>
    harness.document.map((r) => (r === record ? { ...r, ...change } : r))
  // Without a breakout distance the legs still separate, but nothing marks
  // or dimensions the point.
  const unbundled = await convertCircuitJsonToDrawingSvg(
    replace(harness.cable, {
      breakout_distance: undefined,
      breakout_distance_tolerance: undefined,
    }),
  )
  expect(unbundled).not.toContain("40±5mm")
  expect(svg).toContain("data-harness-breakout")
  expect(unbundled).not.toContain("data-harness-breakout")

  for (const [reason, document] of Object.entries({
    "a wire without its branch": replace(harness.wires[0]!, {
      cad_cable_branch_id: undefined,
    }),
    "a wire on a missing branch": replace(harness.wires[0]!, {
      cad_cable_branch_id: "missing",
    }),
    "pin beyond the branch housing": replace(harness.wires[0]!, {
      to_pin_number: 4,
    }),
    "pin beyond the from housing": replace(harness.wires[0]!, {
      from_pin_number: 7,
    }),
    "two wires on one branch pin": replace(harness.wires[1]!, {
      to_pin_number: 3,
    }),
    "two wires on one from pin": replace(harness.wires[3]!, {
      from_pin_number: 1,
    }),
    "a single branch": harness.document.filter(
      (r) =>
        r !== harness.branches[1] &&
        (r as { cad_cable_branch_id?: string }).cad_cable_branch_id !==
          "branch_1",
    ),
    "a branch without wires": harness.document.filter(
      (r) => !harness.wires.slice(3).includes(r as never),
    ),
    "a leg no longer than the breakout": replace(harness.branches[0]!, {
      nominal_length: 40,
    }),
    "a branch balloon without its branch": replace(harness.balloons[2]!, {
      cad_cable_branch_id: undefined,
    }),
    "a view too short for the stacked connectors": replace(harness.view, {
      height: 40,
    }),
  }))
    await expect(
      convertCircuitJsonToDrawingSvg(document),
      reason,
    ).rejects.toThrow()
  await expect(svg).toMatchSvgSnapshot(import.meta.path)
})
