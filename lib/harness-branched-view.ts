import {
  type CableConnector,
  parseConnectorString,
} from "@tscircuit/cableprinter"
import type {
  CadCable,
  CadCableBranch,
  CadCableWire,
  DrawingBalloon,
  DrawingDimensionLine,
  DrawingPage,
  DrawingWiringHarnessView,
} from "circuit-json"
import { contactCount } from "./cable-ends"
import { renderDrawingDimensionLine } from "./dimensions"
import { drawingStyle } from "./drawing-style"
import {
  balloonBand,
  balloonSvg,
  connectorLabels,
  connectorSvg,
  connectorTarget,
  dimensionBand,
  formatMm,
  type PlacedConnector,
  placeConnector,
  sideGutter,
} from "./harness-view"
import { layoutWeave } from "./harness-weave"
import { paperToSvg, svgToPaper } from "./paper"
import { escapeXml } from "./svg"

/** A branched cable: one from connector whose wires fan out to the connector
 * of each branch. Every wire names its branch. */
export interface BranchedHarnessCable {
  cable: CadCable
  from: CableConnector
  branches: (CadCableBranch & { connector: CableConnector })[]
  wires: (CadCableWire & { cad_cable_branch_id: string })[]
}

export const resolveBranchConnector = (definition: string) =>
  parseConnectorString(definition.trim().toLowerCase())

type Point = { x: number; y: number }

/** Paper mm between stacked branch connectors. */
const legGap = 12
/** Paper mm from the view's top or bottom edge to the first leg length. */
const legRowInset = 4
/** Paper mm between leg lengths that share an edge. */
const legRowPitch = 6

const lengthText = (length: number, tolerance?: number) =>
  `${formatMm(length)}${tolerance ? `±${formatMm(tolerance)}` : ""}mm`

export function renderBranchedHarnessView(
  view: DrawingWiringHarnessView,
  page: DrawingPage,
  { cable, from: fromConnector, branches, wires }: BranchedHarnessCable,
  balloons: DrawingBalloon[],
) {
  const id = view.drawing_wiring_harness_view_id
  const center = paperToSvg(view.center, page)
  const left = center.x - view.width / 2
  const top = center.y - view.height / 2
  const bodyBand = view.height - balloonBand - dimensionBand
  const span = view.width - 2 * sideGutter
  const gaps = (branches.length - 1) * legGap
  const stackWidth = branches.reduce((sum, b) => sum + b.connector.bodyWidth, 0)
  const maxBranchDepth = Math.max(...branches.map((b) => b.connector.bodyDepth))
  const maxDepth = Math.max(fromConnector.bodyDepth, maxBranchDepth)
  const scale =
    view.scale ??
    Math.min(
      (bodyBand - gaps) / (stackWidth + 1),
      bodyBand / (fromConnector.bodyWidth + 1),
      (0.1 * span) / maxDepth,
    )
  if (
    !(scale > 0) ||
    stackWidth * scale + gaps > bodyBand + 1e-9 ||
    fromConnector.bodyWidth * scale > bodyBand + 1e-9
  )
    throw Error(`Harness view ${id} is too small for its connectors`)

  const centerY = top + balloonBand + bodyBand / 2
  const from = placeConnector(
    fromConnector,
    left + sideGutter + fromConnector.bodyDepth * scale,
    centerY,
    scale,
    -1,
  )
  // Branch connectors are stacked on the right with their wire exits aligned.
  const branchRearX = left + view.width - sideGutter - maxBranchDepth * scale
  let cursor = centerY - (stackWidth * scale + gaps) / 2
  const placed = new Map<string, PlacedConnector>()
  for (const branch of branches) {
    const height = branch.connector.bodyWidth * scale
    placed.set(
      branch.cad_cable_branch_id,
      placeConnector(
        branch.connector,
        branchRearX,
        cursor + height / 2,
        scale,
        1,
      ),
    )
    cursor += height + legGap
  }

  const runs = wires.map((wire) => ({
    branchId: wire.cad_cable_branch_id,
    fromY: from.pinY(wire.from_pin_number),
    toY: placed.get(wire.cad_cable_branch_id)!.pinY(wire.to_pin_number),
  }))
  const rank = (key: "fromY" | "toY") => {
    const order = runs.map((_, index) => index)
    order.sort((a, b) => runs[a]![key] - runs[b]![key])
    return runs.map((_, index) => order.indexOf(index))
  }
  const fromRank = rank("fromY")
  // Branches do not overlap on paper, so ranking by landing height also groups
  // the wires of each branch into adjacent trunk lanes.
  const toRank = rank("toY")

  // The trunk is a tight bundle: lanes follow the from connector's contact
  // spacing but never close up further than a legible wire needs.
  const fromExtent =
    Math.max(...runs.map((run) => run.fromY)) -
    Math.min(...runs.map((run) => run.fromY))
  const lanePitch =
    runs.length > 1 ? Math.max(fromExtent / (runs.length - 1), 2.2) : 0
  const laneY = (lane: number) =>
    centerY + (lane - (runs.length - 1) / 2) * lanePitch
  const pitches = [fromConnector, ...branches.map((b) => b.connector)].flatMap(
    (c) => ("pitch" in c ? [c.pitch] : []),
  )
  const wireWidth = Math.min(
    Math.min(2, ...pitches.map((pitch) => pitch * 0.6)) * scale,
    runs.length > 1 ? 0.26 * lanePitch : 1e9,
    1.8,
  )
  const halo =
    runs.length > 1 ? Math.min(0.4, 0.25 * (lanePitch - wireWidth)) : 0

  // After the breakout each branch keeps its lanes as one leg, moved as a
  // block onto its connector's centerline.
  const legLaneY = runs.map((run, index) => {
    const lanes = runs.flatMap((other, at) =>
      other.branchId === run.branchId ? [toRank[at]!] : [],
    )
    const middle = (Math.min(...lanes) + Math.max(...lanes)) / 2
    const target = placed.get(run.branchId)!
    return (
      (target.top + target.bottom) / 2 + (toRank[index]! - middle) * lanePitch
    )
  })

  const rearSpan = branchRearX - from.rearX
  const stub = Math.min(3, 0.04 * rearSpan)
  const fan = (shifts: number[]) => {
    const shift = Math.max(...shifts)
    return shift < 1e-6 ? 0 : Math.min(Math.max(2 * shift, 4), 0.2 * rearSpan)
  }
  const gatherStartX = from.rearX + stub
  const gatherEndX =
    gatherStartX +
    fan(runs.map((run, i) => Math.abs(run.fromY - laneY(fromRank[i]!))))
  const breakoutX = from.rearX + 0.42 * rearSpan
  const splitRun = Math.min(
    Math.max(
      ...runs.map((_, i) => Math.abs(legLaneY[i]! - laneY(toRank[i]!))),
      2,
    ),
    0.3 * rearSpan,
  )
  const spreadEndX = branchRearX - stub
  const spreadStartX =
    spreadEndX - fan(runs.map((run, i) => Math.abs(run.toY - legLaneY[i]!)))

  // Wires are put into branch order before the breakout, so no leg crosses
  // another after it.
  const weave = layoutWeave(
    runs.map((_, index) => ({
      fromLane: fromRank[index]!,
      toLane: toRank[index]!,
    })),
  )
  const weaveEndX = breakoutX - 4
  const bundleLength = weaveEndX - gatherEndX
  const weaveUnit = weave.width
    ? Math.min(2 * Math.min(lanePitch, 8), (0.9 * bundleLength) / weave.width)
    : 0
  const weaveLeftX =
    (gatherEndX + weaveEndX) / 2 - (weave.width * weaveUnit) / 2
  const paths = runs.map((run, index) => {
    const points: Point[] = [
      { x: from.rearX - 1, y: run.fromY },
      { x: gatherStartX, y: run.fromY },
      { x: gatherEndX, y: laneY(fromRank[index]!) },
      ...weave.paths[index]!.map((point) => ({
        x: weaveLeftX + point.x * weaveUnit,
        y: laneY(point.y),
      })),
      { x: breakoutX, y: laneY(toRank[index]!) },
      { x: breakoutX + splitRun, y: legLaneY[index]! },
      { x: spreadStartX, y: legLaneY[index]! },
      { x: spreadEndX, y: run.toY },
      { x: branchRearX + 1, y: run.toY },
    ]
    return points
      .filter(
        (point, at) =>
          !at ||
          Math.hypot(point.x - points[at - 1]!.x, point.y - points[at - 1]!.y) >
            1e-6,
      )
      .map((point, at) => `${at ? "L" : "M"} ${point.x} ${point.y}`)
      .join(" ")
  })
  const drawOrder = runs
    .map((_, index) => index)
    .sort(
      (a, b) =>
        Math.abs(toRank[a]! - fromRank[a]!) -
          Math.abs(toRank[b]! - fromRank[b]!) || a - b,
    )
  const strokePath = (index: number, width: number, color: string) =>
    `<path d="${paths[index]}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linejoin="round"/>`
  const wireSvg = drawOrder
    .map(
      (index) =>
        (halo ? strokePath(index, wireWidth + 2 * halo, "white") : "") +
        strokePath(index, wireWidth, "black") +
        strokePath(
          index,
          wireWidth - 2 * drawingStyle.harnessWireOutlineWidth,
          "white",
        ),
    )
    .join("")

  const trunkTop = laneY(0) - wireWidth / 2
  const trunkBottom = laneY(runs.length - 1) + wireWidth / 2
  // A stated breakout distance is measured to the end of whatever holds the
  // trunk together, so that end is drawn as a band across the bundle.
  const band =
    cable.breakout_distance === undefined
      ? ""
      : `<rect data-harness-breakout="true" x="${breakoutX - 1.6}" y="${trunkTop - 1}" width="1.6" height="${trunkBottom - trunkTop + 2}" fill="white" stroke="black" stroke-width="${drawingStyle.harnessOutlineWidth}"/>`

  // Unnamed ends are lettered in order: A for the from connector, then B, C…
  const fromDesignator = cable.from_connector_name ?? "A"
  const designators = new Map(
    branches.map((branch, index) => [
      branch.cad_cable_branch_id,
      branch.to_connector_name ?? String.fromCharCode(66 + index),
    ]),
  )
  let labels = connectorLabels(
    from,
    fromDesignator,
    wires.map((wire) => wire.from_pin_number),
    scale,
  )
  for (const branch of branches) {
    labels += connectorLabels(
      placed.get(branch.cad_cable_branch_id)!,
      designators.get(branch.cad_cable_branch_id)!,
      wires
        .filter((w) => w.cad_cable_branch_id === branch.cad_cable_branch_id)
        .map((w) => w.to_pin_number),
      scale,
    )
  }

  // Every stated length gets one dimension from the from connector's wire
  // exit: to the breakout below the trunk, and to each branch connector on
  // the outside of the stack, nearest branch innermost.
  const dimensionLine = (
    key: string,
    name: string,
    endX: number,
    y: number,
    startEdgeY: number,
    endEdgeY: number,
    text: string,
  ) => {
    const line: DrawingDimensionLine = {
      type: "drawing_dimension_line",
      drawing_dimension_line_id: `${id}:${key}`,
      name,
      start: svgToPaper({ x: from.rearX, y }, page),
      end: svgToPaper({ x: endX, y }, page),
      edge_ref_start: svgToPaper({ x: from.rearX, y: startEdgeY }, page),
      edge_ref_end: svgToPaper({ x: endX, y: endEdgeY }, page),
      text,
    }
    return renderDrawingDimensionLine(line, page).svg
  }
  let dimensions = ""
  if (cable.breakout_distance !== undefined)
    dimensions += dimensionLine(
      "breakout",
      `${cable.name} breakout`,
      breakoutX,
      from.bottom + 7,
      from.bottom,
      trunkBottom + 1,
      lengthText(cable.breakout_distance, cable.breakout_distance_tolerance),
    )
  // Leg lengths sit at the outer edges of the view, outside the balloons:
  // the first half of the branches along the top, the rest along the bottom.
  // Two legs are told apart by position; more are named.
  const isUpper = (index: number) => index < (branches.length - 1) / 2
  let lowestRowY = 0
  for (const side of [-1, 1] as const) {
    const sideBranches = branches
      .map((branch, index) => ({ branch, index }))
      .filter(({ index }) => isUpper(index) === side < 0)
      .filter(({ branch }) => branch.nominal_length !== undefined)
    // The branch nearest the edge takes the row nearest the connectors.
    if (side > 0) sideBranches.reverse()
    sideBranches.forEach(({ branch }, row) => {
      const target = placed.get(branch.cad_cable_branch_id)!
      const y =
        (side < 0 ? top + legRowInset : top + view.height - legRowInset) +
        side * legRowPitch * row
      lowestRowY = Math.max(lowestRowY, y)
      dimensions += dimensionLine(
        `length:${branch.cad_cable_branch_id}`,
        `${cable.name} to ${designators.get(branch.cad_cable_branch_id)}`,
        target.rearX,
        y,
        side < 0 ? from.top : from.bottom,
        side < 0 ? target.top : target.bottom,
        (branches.length > 2
          ? `${fromDesignator}-${designators.get(branch.cad_cable_branch_id)} `
          : "") + lengthText(branch.nominal_length!, branch.length_tolerance),
      )
    })
  }

  // The wire callout rings the trunk where it is gathered and still in
  // from-connector order.
  const bundle = {
    x: weaveUnit ? (gatherEndX + weaveLeftX) / 2 : (gatherEndX + weaveEndX) / 2,
    y: centerY,
    rx: 3,
    ry: (trunkBottom - trunkTop) / 2 + 1.6,
  }
  const callouts = balloons
    .map((balloon) =>
      balloonSvg(
        balloon,
        balloon.harness_target === "from_connector"
          ? connectorTarget(from)
          : balloon.harness_target === "to_connector"
            ? connectorTarget(
                placed.get(balloon.cad_cable_branch_id!)!,
                // A lower branch is called out from below.
                !isUpper(
                  branches.findIndex(
                    (b) =>
                      b.cad_cable_branch_id === balloon.cad_cable_branch_id,
                  ),
                ),
              )
            : {
                x: bundle.x + bundle.rx * Math.SQRT1_2,
                y: bundle.y - bundle.ry * Math.SQRT1_2,
              },
        page,
      ),
    )
    .join("")
  const ring = balloons.some((b) => b.harness_target === "wires")
    ? `<ellipse cx="${bundle.x}" cy="${bundle.y}" rx="${bundle.rx}" ry="${bundle.ry}" fill="none" stroke="${drawingStyle.dimensionColor}" stroke-width="${drawingStyle.dimensionWidth}"/>`
    : ""

  const name = escapeXml(view.display_name ?? view.name ?? cable.name)
  return `<g data-drawing-wiring-harness-view-id="${escapeXml(id)}" data-harness-branches="${branches.length}"><title>${name}</title>${wireSvg}${band}${connectorSvg(from, scale)}${[...placed.values()].map((p) => connectorSvg(p, scale)).join("")}${ring}${labels}${dimensions}${callouts}<text x="${center.x}" y="${Math.max(top + view.height, lowestRowY + 3) + 3.5}" text-anchor="middle" font-size="2.8">${name} · LENGTH NOT TO SCALE</text></g>`
}

/** Pin and reference checks for a branched cable, before any geometry. */
export function validateBranchedHarnessCable({
  cable,
  from,
  branches,
  wires,
}: BranchedHarnessCable) {
  const id = cable.cad_cable_id
  if (branches.length < 2)
    throw Error(
      `Branched cable ${id} needs at least two cad_cable_branch records`,
    )
  if (!wires.length)
    throw Error(
      `Cable ${id} needs cad_cable_wire records to be drawn as a harness`,
    )
  const check = (
    label: string,
    connector: CableConnector,
    pins: { wire: string; pin: number }[],
  ) => {
    const count = contactCount(connector)
    if (count === undefined)
      throw Error(
        `Cable ${id} has wires but its ${label} has no numbered contacts`,
      )
    const used = new Set<number>()
    for (const { wire, pin: number } of pins) {
      if (number > count)
        throw Error(
          `Wire ${wire} uses pin ${number} of ${label}, a ${count}-contact connector`,
        )
      if (used.has(number))
        throw Error(`Cable ${id} lands two wires on pin ${number} of ${label}`)
      used.add(number)
    }
  }
  check(
    "the from connector",
    from,
    wires.map((w) => ({ wire: w.cad_cable_wire_id, pin: w.from_pin_number })),
  )
  for (const branch of branches) {
    const own = wires.filter(
      (w) => w.cad_cable_branch_id === branch.cad_cable_branch_id,
    )
    if (!own.length)
      throw Error(
        `Branch ${branch.cad_cable_branch_id} of cable ${id} has no wires`,
      )
    check(
      `branch ${branch.cad_cable_branch_id}`,
      branch.connector,
      own.map((w) => ({ wire: w.cad_cable_wire_id, pin: w.to_pin_number })),
    )
  }
  for (const wire of wires)
    if (
      !branches.some((b) => b.cad_cable_branch_id === wire.cad_cable_branch_id)
    )
      throw Error(
        `Wire ${wire.cad_cable_wire_id} references missing branch ${wire.cad_cable_branch_id}`,
      )
  if (
    cable.breakout_distance !== undefined &&
    branches.some(
      (b) =>
        b.nominal_length !== undefined &&
        b.nominal_length <= cable.breakout_distance!,
    )
  )
    throw Error(`Cable ${id} has a branch no longer than its breakout distance`)
}
