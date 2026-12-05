import {
  type CadCable,
  type CadCableWire,
  cad_cable,
  cad_cable_branch,
  cad_cable_wire,
  type DrawingBalloon,
  type DrawingWiringHarnessView,
  type DrawingPage,
  drawing_balloon,
  drawing_wiring_harness_view,
  drawing_page,
} from "circuit-json"
import { type CableEnds, contactCount, resolveCableEnds } from "./cable-ends"
import {
  type BranchedHarnessCable,
  resolveBranchConnector,
  validateBranchedHarnessCable,
} from "./harness-branched-view"
import { paperToSvg } from "./paper"
import type { DrawingDocument } from "./types"

/** A cable with its resolved mating interfaces and conductors in from-pin order. */
export interface HarnessCable {
  cable: CadCable
  ends: CableEnds
  wires: CadCableWire[]
}

/** Scalar validation belongs to circuit-json; references, pin ranges and paper
 * bounds are validated here, before any geometry is resolved. */
export function parseHarnessDrawing(input: DrawingDocument) {
  const views: DrawingWiringHarnessView[] = []
  const balloons: DrawingBalloon[] = []
  const ids = new Set<string>()
  const unique = (kind: string, id: string) => {
    if (ids.has(`${kind}:${id}`)) throw Error(`Duplicate ${kind} ID: ${id}`)
    ids.add(`${kind}:${id}`)
  }
  for (const record of input) {
    if (record.type === "drawing_wiring_harness_view") {
      const view = drawing_wiring_harness_view.parse(record)
      unique("drawing harness view", view.drawing_wiring_harness_view_id)
      views.push(view)
    } else if (record.type === "drawing_balloon") {
      const balloon = drawing_balloon.parse(record)
      unique("drawing balloon", balloon.drawing_balloon_id)
      balloons.push(balloon)
    }
  }
  const cables = new Map<string, HarnessCable>()
  const branched = new Map<string, BranchedHarnessCable>()
  if (!views.length && !balloons.length)
    return { views, balloons, cables, branched }

  const pages = new Map<string, DrawingPage>()
  for (const record of input)
    if (record.type === "drawing_page") {
      const page = drawing_page.parse(record)
      pages.set(page.drawing_page_id, page)
    }
  const pageOf = (kind: string, id: string, pageId: string) => {
    const page = pages.get(pageId)
    if (!page)
      throw Error(`${kind} ${id} references missing drawing page ${pageId}`)
    return page
  }

  const cableIds = new Set(views.map((view) => view.cad_cable_id))
  for (const record of input) {
    if (record.type !== "cad_cable") continue
    const id = (record as { cad_cable_id?: unknown }).cad_cable_id
    if (typeof id !== "string" || !cableIds.has(id)) continue
    if (cables.has(id) || branched.has(id))
      throw Error(`Duplicate cable ID: ${id}`)
    const cable = cad_cable.parse(record)
    if (cable.from_connector_cableprinter_string !== undefined) {
      branched.set(id, {
        cable,
        from: resolveBranchConnector(cable.from_connector_cableprinter_string),
        branches: [],
        wires: [],
      })
      continue
    }
    cables.set(id, {
      cable,
      // circuit-json requires the definition on every two-ended cable.
      ends: resolveCableEnds(cable.cableprinter_string!),
      wires: [],
    })
  }
  for (const id of cableIds)
    if (!cables.has(id) && !branched.has(id))
      throw Error(`Harness drawing references missing cable: ${id}`)
  const branchIds = new Set<string>()
  for (const record of input) {
    if (record.type !== "cad_cable_branch") continue
    const target = branched.get(
      (record as { cad_cable_id?: string }).cad_cable_id ?? "",
    )
    if (!target) continue
    const branch = cad_cable_branch.parse(record)
    if (branchIds.has(branch.cad_cable_branch_id))
      throw Error(`Duplicate cable branch ID: ${branch.cad_cable_branch_id}`)
    branchIds.add(branch.cad_cable_branch_id)
    target.branches.push({
      ...branch,
      connector: resolveBranchConnector(
        branch.to_connector_cableprinter_string,
      ),
    })
  }
  const wireIds = new Set<string>()
  for (const record of input) {
    if (record.type !== "cad_cable_wire") continue
    const cableId = (record as { cad_cable_id?: string }).cad_cable_id ?? ""
    const branchedTarget = branched.get(cableId)
    if (branchedTarget) {
      const wire = cad_cable_wire.parse(record)
      if (wireIds.has(wire.cad_cable_wire_id))
        throw Error(`Duplicate cable wire ID: ${wire.cad_cable_wire_id}`)
      wireIds.add(wire.cad_cable_wire_id)
      const branchId = wire.cad_cable_branch_id
      if (branchId === undefined)
        throw Error(
          `Wire ${wire.cad_cable_wire_id} of branched cable ${cableId} needs a cad_cable_branch_id`,
        )
      branchedTarget.wires.push({ ...wire, cad_cable_branch_id: branchId })
      continue
    }
    const target = cables.get(cableId)
    if (!target) continue
    const wire = cad_cable_wire.parse(record)
    if (wireIds.has(wire.cad_cable_wire_id))
      throw Error(`Duplicate cable wire ID: ${wire.cad_cable_wire_id}`)
    wireIds.add(wire.cad_cable_wire_id)
    target.wires.push(wire)
  }
  for (const harness of branched.values()) {
    validateBranchedHarnessCable(harness)
    harness.wires.sort((a, b) => a.from_pin_number - b.from_pin_number)
  }
  for (const { cable, ends, wires } of cables.values()) {
    const counts = {
      from: contactCount(ends.from),
      to: contactCount(ends.to),
    }
    if (!wires.length) {
      // A multi-contact cable has no drawable wiring until it is stated.
      if ((counts.from ?? 1) > 1 || (counts.to ?? 1) > 1)
        throw Error(
          `Cable ${cable.cad_cable_id} needs cad_cable_wire records to be drawn as a harness`,
        )
      continue
    }
    for (const end of ["from", "to"] as const) {
      const count = counts[end]
      if (count === undefined)
        throw Error(
          `Cable ${cable.cad_cable_id} has wires but its ${end} connector has no numbered contacts`,
        )
      const used = new Set<number>()
      for (const wire of wires) {
        const pin = wire[`${end}_pin_number`]
        if (pin > count)
          throw Error(
            `Wire ${wire.cad_cable_wire_id} uses ${end} pin ${pin} of a ${count}-contact connector`,
          )
        if (used.has(pin))
          throw Error(
            `Cable ${cable.cad_cable_id} lands two wires on ${end} pin ${pin}`,
          )
        used.add(pin)
      }
    }
    wires.sort((a, b) => a.from_pin_number - b.from_pin_number)
  }

  for (const view of views) {
    const page = pageOf(
      "Harness view",
      view.drawing_wiring_harness_view_id,
      view.drawing_page_id,
    )
    const center = paperToSvg(view.center, page)
    if (
      center.x - view.width / 2 < -1e-9 ||
      center.x + view.width / 2 > page.width + 1e-9 ||
      center.y - view.height / 2 < -1e-9 ||
      center.y + view.height / 2 > page.height + 1e-9
    )
      throw Error(
        `Harness view ${view.drawing_wiring_harness_view_id} extends outside its page`,
      )
  }
  for (const balloon of balloons)
    if (
      !views.some(
        (v) =>
          v.drawing_wiring_harness_view_id ===
          balloon.drawing_wiring_harness_view_id,
      )
    )
      throw Error(
        `Balloon ${balloon.drawing_balloon_id} references missing harness view ${balloon.drawing_wiring_harness_view_id}`,
      )
  for (const balloon of balloons) {
    const view = views.find(
      (v) =>
        v.drawing_wiring_harness_view_id ===
        balloon.drawing_wiring_harness_view_id,
    )!
    const harness = branched.get(view.cad_cable_id)
    if (!harness || balloon.harness_target !== "to_connector") continue
    if (
      !harness.branches.some(
        (b) => b.cad_cable_branch_id === balloon.cad_cable_branch_id,
      )
    )
      throw Error(
        `Balloon ${balloon.drawing_balloon_id} points at a branch connector and needs the cad_cable_branch_id of a branch of cable ${view.cad_cable_id}`,
      )
  }
  return { views, balloons, cables, branched }
}
export type HarnessDrawing = ReturnType<typeof parseHarnessDrawing>
