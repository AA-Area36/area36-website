import { classifyQuorumRows, normalizeSeatFragment } from "./classification"
import { QUORUM_AREA_OFFICES } from "./constants"
import type { ClassifiedQuorumRow, QuorumAdminRow, QuorumAttendanceBreakdown, QuorumAttendanceCounts, QuorumCheckInSummary, QuorumRosterRow } from "./types"

function emptyCounts(): QuorumAttendanceCounts {
  return { voting: 0, nonVoting: 0, total: 0 }
}

function countAttendee(counts: QuorumAttendanceCounts, row: ClassifiedQuorumRow) {
  counts[row.effectiveClassification === "voting" ? "voting" : "nonVoting"]++
  counts.total++
}

export function buildQuorumAttendanceBreakdown(rows: ClassifiedQuorumRow[]): QuorumAttendanceBreakdown {
  const positions: QuorumAttendanceBreakdown["positions"] = {}
  const areaOffices: QuorumAttendanceBreakdown["areaOffices"] = {}

  for (const row of rows) {
    if (!row.counted) continue

    const counts = positions[row.servicePosition] ??= emptyCounts()
    countAttendee(counts, row)
    if (row.servicePosition !== "area_officer") continue

    const title = normalizeSeatFragment(row.positionDetail)
      .replace(/^(alt-|alternate-)?area(?:-36)?-/, "$1")
      .replace(/^alt-/, "alternate-")
      .replace(/chair-?person$/, "chair")
    const office = QUORUM_AREA_OFFICES.find(({ value }) => value === title)?.value ?? "other"
    countAttendee(areaOffices[office] ??= emptyCounts(), row)
  }

  return { positions, areaOffices }
}

export function toQuorumRosterRow(row: ClassifiedQuorumRow<QuorumAdminRow>): QuorumRosterRow {
  const parts = row.name.trim().split(/\s+/)
  if (parts.length > 2 && /^(?:jr\.?|sr\.?|ii|iii|iv|v)$/i.test(parts.at(-1) ?? "")) parts.pop()
  const initial = parts.length > 1 ? parts.at(-1)?.match(/\p{L}/u)?.[0] : undefined
  const displayName = initial ? `${parts[0]} ${initial.toUpperCase()}.` : parts[0] || "Name unavailable"

  return {
    submissionId: row.submissionId,
    submittedAt: row.submittedAt,
    displayName,
    district: row.district.trim(),
    servicePosition: row.servicePosition,
    positionDetail: row.positionDetail,
    isAlternate: row.isAlternate,
    counted: row.counted,
    effectiveClassification: row.effectiveClassification,
    conflict: row.conflict,
    hasVotingSeat: !!row.seatKey,
    hasVotingOverride: !!row.adminVotingOverride,
  }
}

export function summarizeQuorumCheckIn(
  rows: QuorumAdminRow[],
  submissionId: string,
  eventOpen: boolean,
): QuorumCheckInSummary | null {
  const row = classifyQuorumRows(rows).rows.find((candidate) => candidate.submissionId === submissionId)
  if (!row) return null

  return {
    name: row.name,
    district: row.district,
    servicePosition: row.servicePosition,
    positionDetail: row.positionDetail,
    representation: row.isAlternate ? "alternate" : "primary",
    votingStatus: row.counted ? row.effectiveClassification : "excluded",
    canEdit: eventOpen && row.counted && !row.adminVotingOverride,
  }
}
