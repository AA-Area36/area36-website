// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest"
import { getSession, type A36Session } from "@/lib/auth"
import { getQuorumAdminRows, getQuorumCountingRows, getQuorumEventByKey } from "@/lib/quorum/google"
import type { QuorumAdminRow, QuorumEvent } from "@/lib/quorum/types"
import { GET, PATCH } from "./route"

vi.mock("@/lib/auth", () => ({ getSession: vi.fn() }))
vi.mock("@/lib/auth/rbac", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/auth/rbac")>(),
  hasPermission: vi.fn().mockResolvedValue(true),
}))
vi.mock("@/lib/quorum/google", () => ({
  applyQuorumCorrection: vi.fn(),
  getQuorumAdminRows: vi.fn(),
  getQuorumCountingRows: vi.fn(),
  getQuorumEventByKey: vi.fn(),
}))

const event: QuorumEvent = {
  eventKey: "quorumEvent123",
  spreadsheetId: "private-sheet",
  eventDate: "2026-12-05",
  title: "Area Committee Meeting",
  status: "open",
  quorumTarget: 4,
  featured: false,
}

const request = new Request(`https://area36.org/api/quorum/${event.eventKey}/admin/attendees`)
const context = { params: Promise.resolve({ eventKey: event.eventKey }) }

function session(isAreaAdmin: boolean): A36Session {
  return {
    user: { id: "test-user", email: "test@example.com", isAreaAdmin, districtAdminFor: [] },
    expires: "2099-12-05T00:00:00.000Z",
  }
}

function attendee(submissionId: string, fields: Partial<QuorumAdminRow> = {}): QuorumAdminRow {
  return {
    submissionId,
    submittedAt: "2026-12-05T15:00:00.000Z",
    servicePosition: "gsr",
    positionDetail: "",
    isAlternate: false,
    seatKey: "gsr:4:saturday",
    adminVotingOverride: "",
    counted: true,
    sheetRowNumber: 2,
    name: "Test Attendee",
    district: "4",
    homeGroup: "Saturday",
    email: "attendee@example.com",
    phone: "5550101",
    streetAddress: "123 Test Street",
    city: "Test City",
    state: "MN",
    zip: "55001",
    correctionReason: "",
    correctedBy: "",
    correctedAt: "",
    source: "test",
    newsletterDelivery: "neither",
    ...fields,
  }
}

describe("Area admin quorum attendance", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getSession).mockResolvedValue(session(true))
    vi.mocked(getQuorumEventByKey).mockResolvedValue(event)
  })

  it.each([null, session(false)])("rejects non-admin sessions before loading private data", async (userSession) => {
    vi.mocked(getSession).mockResolvedValue(userSession)

    const response = await GET(request, context)
    expect(response.status).toBe(401)
    expect(response.headers.get("Cache-Control")).toContain("no-store")
    expect(await response.json()).not.toHaveProperty("breakdown")
    expect((await PATCH(new Request(request, { method: "PATCH" }), context)).status).toBe(401)
    expect(getQuorumEventByKey).not.toHaveBeenCalled()
  })

  it("breaks down the classified roster without counting excluded submissions", async () => {
    vi.mocked(getQuorumAdminRows).mockResolvedValue([
      attendee("primary"),
      attendee("alternate", { servicePosition: "alt_gsr", isAlternate: true, adminVotingOverride: "voting" }),
      attendee("duplicate", { counted: false }),
      attendee("dcm", { servicePosition: "dcm", seatKey: "dcm:4" }),
      attendee("chair", { servicePosition: "area_officer", positionDetail: "Area 36 Chairperson", seatKey: "area-officer:area-chair" }),
      attendee("chair-alt", { servicePosition: "area_officer", positionDetail: "Chair", seatKey: "area-officer:area-chair", isAlternate: true }),
      attendee("committee-chair", { servicePosition: "area_committee_chair", positionDetail: "Archives", seatKey: "area-chair:archives" }),
    ])

    const response = await GET(request, context)
    expect(response.status).toBe(200)
    expect(response.headers.get("Cache-Control")).toContain("private, no-store")
    const data = await response.json()
    expect(data).toMatchObject({
      closed: false,
      canEdit: true,
      breakdown: {
        positions: {
          gsr: { voting: 0, nonVoting: 1, total: 1 },
          alt_gsr: { voting: 1, nonVoting: 0, total: 1 },
          dcm: { voting: 1, nonVoting: 0, total: 1 },
          area_officer: { voting: 1, nonVoting: 1, total: 2 },
          area_committee_chair: { voting: 1, nonVoting: 0, total: 1 },
        },
        areaOffices: [{ label: "Area Chair", counts: { voting: 1, nonVoting: 1, total: 2 } }],
        totals: { voting: 4, nonVoting: 2, total: 6 },
      },
    })
    expect(data).toHaveProperty("rows.length", 7)
  })

  it("returns final counts for a closed event using only the counting columns", async () => {
    const { submissionId, submittedAt, servicePosition, positionDetail, isAlternate, seatKey, adminVotingOverride, counted } = attendee("final")
    vi.mocked(getQuorumCountingRows).mockResolvedValue([{ submissionId, submittedAt, servicePosition, positionDetail, isAlternate, seatKey, adminVotingOverride, counted }])
    vi.mocked(getQuorumEventByKey).mockResolvedValue({ ...event, status: "closed" })

    const response = await GET(request, context)
    const data = await response.json()
    expect(response.status).toBe(200)
    expect(response.headers.get("Cache-Control")).toContain("private, no-store")
    expect(data).toMatchObject({ closed: true, breakdown: { totals: { voting: 1, nonVoting: 0, total: 1 } } })
    expect(data).not.toHaveProperty("rows")
    expect(getQuorumAdminRows).not.toHaveBeenCalled()
  })
})
