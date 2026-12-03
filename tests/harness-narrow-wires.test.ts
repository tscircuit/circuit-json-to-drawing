import { expect, test } from "bun:test"
import "bun-match-svg"
import { convertCircuitJsonToDrawingSvg } from "../lib"

test("narrow harness wires omit non-positive inner core strokes", async () => {
  const path = [
    { x: 0, y: 0, z: 0 },
    { x: 100, y: 0, z: 0 },
  ]
  const cable = (id: string, cableprinter_string: string) => ({
    type: "cad_cable" as const,
    cad_cable_id: id,
    name: id.toUpperCase(),
    from_source_component_id: "source_a",
    to_source_component_id: "source_b",
    cableprinter_string,
    path,
  })
  const makeWires = ({
    cad_cable_id,
    pinCount,
    reverse = false,
  }: {
    cad_cable_id: string
    pinCount: number
    reverse?: boolean
  }) =>
    Array.from({ length: pinCount }, (_, index) => ({
      type: "cad_cable_wire" as const,
      cad_cable_wire_id: `${cad_cable_id}_${index + 1}`,
      cad_cable_id,
      from_pin_number: index + 1,
      to_pin_number: reverse ? pinCount - index : index + 1,
    }))
  const makeView = ({
    cad_cable_id,
    y,
    scale,
    height = 50,
  }: {
    cad_cable_id: string
    y: number
    scale?: number
    height?: number
  }) => ({
    type: "drawing_wiring_harness_view" as const,
    drawing_wiring_harness_view_id: `view_${cad_cable_id}`,
    drawing_page_id: "page",
    cad_cable_id,
    center: { x: 0, y },
    width: 170,
    height,
    ...(scale !== undefined ? { scale } : {}),
  })
  const assertPositiveStrokeWidths = (svg: string) => {
    const widths = [...svg.matchAll(/stroke-width="([^"]+)"/g)].map((m) =>
      Number(m[1]),
    )
    expect(widths.length).toBeGreaterThan(0)
    for (const width of widths) {
      expect(Number.isFinite(width)).toBe(true)
      expect(width).toBeGreaterThan(1e-9)
    }
  }

  // Multi-view comparison sheet: auto-scaled 10-pin JST SH, 1:1 4-pin JST SH,
  // and wider scale=2 4-pin JST PH control view.
  const sheetSvg = await convertCircuitJsonToDrawingSvg([
    { type: "drawing_page", drawing_page_id: "page", width: 240, height: 210 },
    cable("sh10", "jst_sh_pins10"),
    ...makeWires({ cad_cable_id: "sh10", pinCount: 10, reverse: true }),
    makeView({ cad_cable_id: "sh10", y: 66 }),
    cable("sh4_narrow", "jst_sh_pins4"),
    ...makeWires({ cad_cable_id: "sh4_narrow", pinCount: 4 }),
    makeView({ cad_cable_id: "sh4_narrow", y: 4, scale: 1 }),
    cable("ph4_wide", "jst_ph_pins4"),
    ...makeWires({ cad_cable_id: "ph4_wide", pinCount: 4 }),
    makeView({ cad_cable_id: "ph4_wide", y: -62, scale: 2, height: 56 }),
  ])
  assertPositiveStrokeWidths(sheetSvg)
  // Control view (wireWidth = 1.04) retains its hollow inner white stroke (0.54).
  expect(sheetSvg).toContain('stroke="white" stroke-width="0.54"')

  // 1. Default auto-scaled jst_sh_pins10 (wireWidth = 0.39 < 0.5).
  const sh10Svg = await convertCircuitJsonToDrawingSvg([
    { type: "drawing_page", drawing_page_id: "page", width: 240, height: 210 },
    cable("sh10", "jst_sh_pins10"),
    ...makeWires({ cad_cable_id: "sh10", pinCount: 10, reverse: true }),
    makeView({ cad_cable_id: "sh10", y: 0 }),
  ])
  assertPositiveStrokeWidths(sh10Svg)
  const sh10BlackPaths = [
    ...sh10Svg.matchAll(/<path[^>]*stroke="black" stroke-width="([^"]+)"/g),
  ]
  expect(sh10BlackPaths).toHaveLength(10)
  const sh10WhitePaths = [
    ...sh10Svg.matchAll(/<path[^>]*stroke="white" stroke-width="([^"]+)"/g),
  ].map((m) => Number(m[1]))
  // Only crossing-clearance halo paths (stroke-width > wireWidth) appear in white.
  expect(sh10WhitePaths).toHaveLength(10)
  for (const width of sh10WhitePaths) {
    expect(width).toBeCloseTo(0.945, 6)
  }

  // 2. Explicit 1:1 scale=1 jst_sh_pins4 (wireWidth = 0.26 < 0.5).
  const sh4NarrowSvg = await convertCircuitJsonToDrawingSvg([
    { type: "drawing_page", drawing_page_id: "page", width: 240, height: 210 },
    cable("sh4", "jst_sh_pins4"),
    ...makeWires({ cad_cable_id: "sh4", pinCount: 4 }),
    makeView({ cad_cable_id: "sh4", y: 0, scale: 1 }),
  ])
  assertPositiveStrokeWidths(sh4NarrowSvg)
  expect(sh4NarrowSvg.match(/<path[^>]*stroke="black"[^>]*\/>/g)).toHaveLength(
    4,
  )
  const sh4NarrowWhitePaths = [
    ...sh4NarrowSvg.matchAll(
      /<path[^>]*stroke="white" stroke-width="([^"]+)"/g,
    ),
  ].map((m) => Number(m[1]))
  expect(sh4NarrowWhitePaths).toHaveLength(4)
  for (const width of sh4NarrowWhitePaths) {
    expect(width).toBeCloseTo(0.63, 6)
  }

  // 3. Exact floating-point threshold boundary scale = 0.5 / 0.26
  // (wireWidth - 2 * 0.25 ≈ 3.33e-16).
  const boundarySvg = await convertCircuitJsonToDrawingSvg([
    { type: "drawing_page", drawing_page_id: "page", width: 240, height: 210 },
    cable("sh4_edge", "jst_sh_pins4"),
    ...makeWires({ cad_cable_id: "sh4_edge", pinCount: 4 }),
    makeView({ cad_cable_id: "sh4_edge", y: 0, scale: 0.5 / 0.26 }),
  ])
  assertPositiveStrokeWidths(boundarySvg)
  expect(boundarySvg.match(/<path[^>]*stroke="white"[^>]*\/>/g)).toHaveLength(4)

  // 4. Scaled-down jacketed usb_c (scale = 0.1, wireWidth = 0.4 < 0.5).
  const usbSvg = await convertCircuitJsonToDrawingSvg([
    { type: "drawing_page", drawing_page_id: "page", width: 240, height: 210 },
    cable("usb", "usb_c"),
    makeView({ cad_cable_id: "usb", y: 0, scale: 0.1 }),
  ])
  assertPositiveStrokeWidths(usbSvg)
  expect(usbSvg.match(/<path[^>]*stroke="black"[^>]*\/>/g)).toHaveLength(1)
  expect(usbSvg.match(/<path[^>]*stroke="white"[^>]*\/>/g)).toBeNull()

  await expect(sheetSvg).toMatchSvgSnapshot(import.meta.path)
})
