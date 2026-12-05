import type {
  CadCable,
  CadCableBranch,
  CadCableWire,
  DrawingBalloon,
  DrawingPage,
  DrawingWiringHarnessView,
} from "circuit-json"
import { drawingTable } from "./drawing-table"

interface Leg {
  name: string
  connector: string
  length?: number
  tolerance?: number
}
type Wire = [
  fromPin: number,
  leg: number,
  toPin: number,
  signal: string,
  color: string,
]

/** A branched cable sheet: one connector fanning out to several, with a
 * wiring list and optionally a parts list with balloons. Laid out from the
 * page's bottom-left corner. */
export function branchedCableHarness(options: {
  name: string
  from: string
  breakout?: { distance: number; tolerance?: number }
  legs: Leg[]
  wires: Wire[]
  viewHeight?: number
  /** Parts list rows, item 1 first; adds balloons with these item numbers. */
  parts?: {
    rows: [description: string, quantity: number][]
    from: string[]
    wires: string[]
    legs: string[][]
  }
}) {
  const viewHeight = options.viewHeight ?? 90
  const page: DrawingPage = {
    type: "drawing_page",
    drawing_page_id: "page",
    name: options.name,
    width: 230,
    height: viewHeight + 106,
    anchor_alignment: "bottom_left",
  }
  const cable: CadCable = {
    type: "cad_cable",
    cad_cable_id: "cable",
    name: options.name,
    from_source_component_id: "source_p1",
    from_connector_name: "P1",
    from_connector_cableprinter_string: options.from,
    ...(options.breakout && {
      breakout_distance: options.breakout.distance,
      breakout_distance_tolerance: options.breakout.tolerance,
    }),
  }
  const branches = options.legs.map(
    (leg, index): CadCableBranch => ({
      type: "cad_cable_branch",
      cad_cable_branch_id: `branch_${index}`,
      cad_cable_id: "cable",
      to_source_component_id: `source_${leg.name.toLowerCase()}`,
      to_connector_name: leg.name,
      to_connector_cableprinter_string: leg.connector,
      nominal_length: leg.length,
      length_tolerance: leg.tolerance,
      path: [
        { x: 0, y: 0, z: 0 },
        { x: leg.length ?? 100, y: 10 * index, z: 0 },
      ],
    }),
  )
  const wires = options.wires.map(
    ([fromPin, leg, toPin, signal, color]): CadCableWire => ({
      type: "cad_cable_wire",
      cad_cable_wire_id: `wire_${fromPin}`,
      cad_cable_id: "cable",
      cad_cable_branch_id: `branch_${leg}`,
      from_pin_number: fromPin,
      to_pin_number: toPin,
      name: signal,
      color,
      wire_awg: 28,
    }),
  )
  const view: DrawingWiringHarnessView = {
    type: "drawing_wiring_harness_view",
    drawing_wiring_harness_view_id: "harness",
    drawing_page_id: "page",
    cad_cable_id: "cable",
    center: { x: 115, y: page.height - 10 - viewHeight / 2 },
    width: 206,
    height: viewHeight,
  }
  // Core writes these rows from the wires; here they are written out. A
  // branched cable's wiring list names the connector each wire lands on.
  const wiringTable = drawingTable(
    {
      drawing_table_id: "wiring",
      drawing_page_id: "page",
      name: "Wiring",
      anchor_position: { x: 10, y: 78 },
      anchor_alignment: "top_left",
      column_widths: [14, 22, 22, 16, 14],
    },
    6,
    [
      [
        "P1",
        { text: "SIGNAL", size: 2.2 },
        { text: "COLOR", size: 2.2 },
        { text: "TO", size: 2.2 },
        { text: "PIN", size: 2.2 },
      ],
      ...[...options.wires]
        .sort((a, b) => a[0] - b[0])
        .map(([fromPin, leg, toPin, signal, color]) => [
          String(fromPin),
          signal,
          color,
          options.legs[leg]!.name,
          String(toPin),
        ]),
    ],
  )
  const parts = options.parts
  const bomTable = parts
    ? drawingTable(
        {
          drawing_table_id: "bom",
          drawing_page_id: "page",
          name: "Parts list",
          anchor_position: { x: 220, y: 78 },
          anchor_alignment: "top_right",
          column_widths: [10, 76, 14],
        },
        6,
        [
          [
            { text: "NO.", size: 2.2 },
            { text: "DESCRIPTION", size: 2.2 },
            { text: "QTY", size: 2.2 },
          ],
          ...parts.rows.map(([description, quantity], index) => [
            String(index + 1),
            { text: description, align: "left" as const },
            String(quantity),
          ]),
        ],
      )
    : []
  // Balloons sit just inside the leg lengths: along the top for the from
  // connector, the trunk and the first half of the branches, and along the
  // bottom for the remaining branches.
  const left = view.center.x - view.width / 2
  const top = view.center.y + viewHeight / 2
  const balloon = (
    id: string,
    texts: string[],
    target: DrawingBalloon["harness_target"],
    x: number,
    alignment: DrawingBalloon["anchor_alignment"],
    branchId?: string,
  ): DrawingBalloon => ({
    type: "drawing_balloon",
    drawing_balloon_id: id,
    drawing_wiring_harness_view_id: "harness",
    texts,
    harness_target: target,
    ...(branchId && { cad_cable_branch_id: branchId }),
    anchor_position: {
      x,
      y: alignment.startsWith("top") ? top - 7 : top - viewHeight + 7,
    },
    anchor_alignment: alignment,
  })
  const balloons: DrawingBalloon[] = parts
    ? [
        balloon(
          "balloon_from",
          parts.from,
          "from_connector",
          left + 21,
          "top_right",
        ),
        balloon(
          "balloon_wires",
          parts.wires,
          "wires",
          left + 0.3 * view.width,
          "top_center",
        ),
        ...parts.legs.map((texts, index) =>
          balloon(
            `balloon_branch_${index}`,
            texts,
            "to_connector",
            left + view.width - 21,
            index < (parts.legs.length - 1) / 2 ? "top_left" : "bottom_left",
            `branch_${index}`,
          ),
        ),
      ]
    : []
  return {
    page,
    cable,
    branches,
    wires,
    view,
    wiringTable,
    bomTable,
    balloons,
    document: [
      page,
      cable,
      ...branches,
      ...wires,
      view,
      ...wiringTable,
      ...bomTable,
      ...balloons,
    ],
  }
}
