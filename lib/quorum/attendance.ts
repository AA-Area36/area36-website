import { normalizeSeatFragment } from "./classification"
import type { ClassifiedQuorumRow, QuorumAttendanceBreakdown, QuorumAttendanceCounts } from "./types"

function emptyCounts(): QuorumAttendanceCounts {
  return { voting: 0, nonVoting: 0, total: 0 }
}

function countAttendee(counts: QuorumAttendanceCounts, row: ClassifiedQuorumRow) {
  counts[row.effectiveClassification === "voting" ? "voting" : "nonVoting"]++
  counts.total++
}

export function buildQuorumAttendanceBreakdown(
  { rows, voting, nonVoting, total }: QuorumAttendanceCounts & { rows: ClassifiedQuorumRow[] },
): QuorumAttendanceBreakdown {
  const positions: QuorumAttendanceBreakdown["positions"] = {}
  const areaOffices = new Map([["area-chair", { label: "Area Chair", counts: emptyCounts() }]])

  for (const row of rows) {
    if (!row.counted) continue

    const counts = positions[row.servicePosition] ??= emptyCounts()
    countAttendee(counts, row)
    if (row.servicePosition !== "area_officer") continue

    const title = row.positionDetail.trim()
    const normalizedTitle = normalizeSeatFragment(title)
    const key = /^(area(-36)?-)?chair(-?person)?$/.test(normalizedTitle) ? "area-chair" : normalizedTitle
    const office = areaOffices.get(key) ?? { label: title || "Office unspecified", counts: emptyCounts() }
    countAttendee(office.counts, row)
    areaOffices.set(key, office)
  }

  return {
    positions,
    areaOffices: Array.from(areaOffices, ([id, office]) => ({ id, ...office })),
    totals: { voting, nonVoting, total },
  }
}
