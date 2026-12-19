import { describe, expect, test } from "bun:test"
import type { DrawingPage, DrawingTable, DrawingTableCell } from "circuit-json"
import { convertCircuitJsonToDrawingSvg } from "../lib"
import { isOnPaper } from "../lib/paper"
import { parseDrawingTables, renderDrawingTables } from "../lib/table"

describe("table paper bounds epsilon and narrow cell layout", () => {
  test("accepts flush-edge tables whose decimal column/row sizes sum to page bounds", async () => {
    const page: DrawingPage = {
      type: "drawing_page",
      drawing_page_id: "page",
      name: "Decimal flush table",
      width: 297,
      height: 210,
      anchor_alignment: "center",
    }
    const table: DrawingTable = {
      type: "drawing_table",
      drawing_table_id: "t1",
      drawing_page_id: "page",
      anchor_position: { x: -148.5, y: 105 },
      anchor_alignment: "top_left",
      column_widths: Array(7).fill(297 / 7),
      row_heights: [70, 70, 70],
    }

    const parsed = parseDrawingTables([page, table])
    expect(parsed.tables).toHaveLength(1)

    const svg = await convertCircuitJsonToDrawingSvg([page, table])
    expect(svg).toContain('data-drawing-table-id="t1"')
  })

  test("still rejects tables that extend genuinely outside the page", () => {
    const page: DrawingPage = {
      type: "drawing_page",
      drawing_page_id: "page",
      name: "Out of bounds",
      width: 100,
      height: 100,
      anchor_alignment: "bottom_left",
    }
    const table: DrawingTable = {
      type: "drawing_table",
      drawing_table_id: "t_oob",
      drawing_page_id: "page",
      anchor_position: { x: 0, y: 100 },
      anchor_alignment: "top_left",
      column_widths: [50, 50.5],
      row_heights: [20],
    }

    expect(() => parseDrawingTables([page, table])).toThrow(
      /extends outside its drawing page/,
    )
  })

  test("isOnPaper tolerates floating-point boundary roundoff consistent with view validation", () => {
    const page: DrawingPage = {
      type: "drawing_page",
      drawing_page_id: "page",
      name: "Bounds",
      width: 100,
      height: 100,
      anchor_alignment: "bottom_left",
    }

    expect(isOnPaper({ x: 100 + 1e-13, y: 0 - 1e-13 }, page)).toBe(true)
    expect(isOnPaper({ x: 1 - 1e-13, y: 99 + 1e-13 }, page, 1)).toBe(true)
    expect(isOnPaper({ x: 100.01, y: 50 }, page)).toBe(false)
    expect(isOnPaper({ x: 0.99, y: 50 }, page, 1)).toBe(false)
  })

  test("omits textLength on empty narrow cells and keeps narrow left/right text inside cell bounds", () => {
    const page: DrawingPage = {
      type: "drawing_page",
      drawing_page_id: "page",
      name: "Narrow cells",
      width: 100,
      height: 50,
      anchor_alignment: "bottom_left",
    }
    const table: DrawingTable = {
      type: "drawing_table",
      drawing_table_id: "narrow",
      drawing_page_id: "page",
      anchor_position: { x: 10, y: 40 },
      anchor_alignment: "top_left",
      column_widths: [3, 3, 20],
      row_heights: [8, 8],
    }
    const cells: DrawingTableCell[] = [
      {
        type: "drawing_table_cell",
        drawing_table_cell_id: "empty_narrow",
        drawing_table_id: "narrow",
        start_row_index: 0,
        end_row_index: 0,
        start_column_index: 0,
        end_column_index: 0,
        text: "",
      },
      {
        type: "drawing_table_cell",
        drawing_table_cell_id: "left_narrow",
        drawing_table_id: "narrow",
        start_row_index: 1,
        end_row_index: 1,
        start_column_index: 0,
        end_column_index: 0,
        horizontal_align: "left",
        text: "123",
      },
      {
        type: "drawing_table_cell",
        drawing_table_cell_id: "right_narrow",
        drawing_table_id: "narrow",
        start_row_index: 1,
        end_row_index: 1,
        start_column_index: 1,
        end_column_index: 1,
        horizontal_align: "right",
        text: "456",
      },
    ]

    const parsed = parseDrawingTables([page, table, ...cells])
    const svg = renderDrawingTables(parsed, page)

    const emptyCellSvg = svg.match(
      /data-drawing-table-cell-id="empty_narrow".*?<\/g>/,
    )?.[0]
    expect(emptyCellSvg).toBeDefined()
    expect(emptyCellSvg).not.toContain("textLength=")

    const leftCellSvg = svg.match(
      /data-drawing-table-cell-id="left_narrow".*?<\/g>/,
    )?.[0]
    const rightCellSvg = svg.match(
      /data-drawing-table-cell-id="right_narrow".*?<\/g>/,
    )?.[0]
    expect(leftCellSvg).toBeDefined()
    expect(rightCellSvg).toBeDefined()

    const leftX = Number(leftCellSvg!.match(/<text x="([\d.]+)"/)?.[1])
    const leftTextLen = Number(leftCellSvg!.match(/textLength="([\d.]+)"/)?.[1])
    const rightX = Number(rightCellSvg!.match(/<text x="([\d.]+)"/)?.[1])

    // Left cell spans [10, 13]; right cell spans [13, 16].
    expect(leftX).toBeGreaterThan(10)
    expect(leftX).toBeLessThan(11.5)
    expect(leftX + leftTextLen).toBeLessThanOrEqual(13)

    expect(rightX).toBeGreaterThan(14.5)
    expect(rightX).toBeLessThan(16)
  })
})
