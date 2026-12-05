import { beforeEach, describe, expect, it, vi } from "vitest"
import type { QuorumEvent } from "./types"

const { getQuorumCountingRows } = vi.hoisted(() => ({
  getQuorumCountingRows: vi.fn(),
}))

vi.mock("./google", () => ({ getQuorumCountingRows }))

import { buildQuorumSummary } from "./summary"

const event: QuorumEvent = {
  eventKey: "public-key",
  spreadsheetId: "private-spreadsheet-id",
  title: "Area Committee Meeting",
  eventDate: "2026-08-08",
  quorumTarget: 1,
  status: "open",
  featured: true,
  webViewLink: "https://docs.google.com/private",
}

describe("public quorum summary", () => {
  beforeEach(() => getQuorumCountingRows.mockReset())

  it("returns aggregate fields without Google identifiers or attendee details", async () => {
    const member = {
      submissionId: "private-submission",
      submittedAt: "2026-08-08T12:00:00.000Z",
      servicePosition: "gsr",
      positionDetail: "",
      isAlternate: false,
      seatKey: "gsr:3:new-hope",
      adminVotingOverride: "",
      counted: true,
    }
    const privateOfficeDetail = "Unrecognized office with a private name"
    getQuorumCountingRows.mockResolvedValue([
      member,
      { ...member, submissionId: "alternate", servicePosition: "alt_gsr", isAlternate: true, adminVotingOverride: "voting" },
      { ...member, submissionId: "excluded", counted: false },
      { ...member, submissionId: "chair", servicePosition: "area_officer", positionDetail: "Area 36 Chairperson", seatKey: "area-officer:chair" },
      { ...member, submissionId: "other-officer", servicePosition: "area_officer", positionDetail: privateOfficeDetail, seatKey: "area-officer:private" },
    ])

    const summary = await buildQuorumSummary(event)
    expect(summary).toMatchObject({
      voting: 3,
      nonVoting: 1,
      total: 4,
      breakdown: {
        positions: {
          gsr: { voting: 0, nonVoting: 1, total: 1 },
          alt_gsr: { voting: 1, nonVoting: 0, total: 1 },
          area_officer: { voting: 2, nonVoting: 0, total: 2 },
        },
        areaOffices: {
          chair: { voting: 1, nonVoting: 0, total: 1 },
          other: { voting: 1, nonVoting: 0, total: 1 },
        },
      },
    })
    const body = JSON.stringify(summary)
    for (const privateField of [event.spreadsheetId, privateOfficeDetail, member.submissionId, member.seatKey, "Attendee", "email"]) {
      expect(body).not.toContain(privateField)
    }
  })
})
