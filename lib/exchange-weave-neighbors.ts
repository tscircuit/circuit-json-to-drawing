import type { Weave, WeaveWire } from "./harness-weave"

/** Exchange neighboring wires that are out of order, one column of exchanges
 * at a time, until every wire is in its to lane. Always succeeds, with one
 * crossing per out-of-order pair; wires being passed step aside by one lane. */
export function exchangeWeaveNeighbors(wires: WeaveWire[]): Weave {
  const allLanes = wires.flatMap((wire) => [wire.fromLane, wire.toLane])
  const minLane = Math.min(...allLanes)
  const lanes: (number | undefined)[] = Array.from({
    length: Math.round(Math.max(...allLanes) - minLane) + 1,
  })
  for (const [index, wire] of wires.entries()) {
    lanes[Math.round(wire.fromLane - minLane)] = index
  }
  const targets = wires.map((wire) => Math.round(wire.toLane - minLane))
  const positions = wires.map((wire) => [wire.fromLane])
  const lastMove = wires.map(() => 0)
  for (;;) {
    const candidates = lanes.flatMap((_, lane) => {
      if (lane + 1 >= lanes.length) return []
      const upper = lanes[lane]
      const lower = lanes[lane + 1]
      const outOfOrder =
        upper !== undefined && lower !== undefined
          ? (targets[upper] ?? 0) > (targets[lower] ?? 0)
          : upper !== undefined
            ? (targets[upper] ?? 0) > lane
            : lower !== undefined && (targets[lower] ?? 0) < lane + 1
      return outOfOrder ? [lane] : []
    })
    if (!candidates.length) break
    const continuingCandidates = candidates.filter((lane) => {
      const upper = lanes[lane]
      const lower = lanes[lane + 1]
      return (
        (upper !== undefined && lastMove[upper] === 1) ||
        (lower !== undefined && lastMove[lower] === -1)
      )
    })
    const startingCandidates = candidates.filter(
      (lane) => !continuingCandidates.includes(lane),
    )
    const taken = new Set<number>()
    const chosen: number[] = []
    for (const lane of [...continuingCandidates, ...startingCandidates]) {
      if (taken.has(lane) || taken.has(lane + 1)) continue
      taken.add(lane).add(lane + 1)
      chosen.push(lane)
    }
    lastMove.fill(0)
    for (const lane of chosen) {
      const upper = lanes[lane]
      const lower = lanes[lane + 1]
      lanes[lane] = lower
      lanes[lane + 1] = upper
      if (upper !== undefined) lastMove[upper] = 1
      if (lower !== undefined) lastMove[lower] = -1
    }
    for (const [lane, wire] of lanes.entries()) {
      if (wire !== undefined) positions[wire]?.push(minLane + lane)
    }
  }
  const width = (positions[0]?.length ?? 1) - 1
  return {
    paths: positions.map((lanesByColumn) => {
      const points = lanesByColumn.map((y, x) => ({ x, y }))
      const corners = points.filter((point, at) => {
        const before = points[at - 1]
        const after = points[at + 1]
        if (!before) return after !== undefined && after.y !== point.y
        if (!after) return before.y !== point.y
        return after.y - point.y !== point.y - before.y
      })
      return corners
    }),
    width,
  }
}
