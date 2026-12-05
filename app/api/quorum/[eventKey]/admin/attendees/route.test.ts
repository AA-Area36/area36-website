// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest"
import { getSession, type A36Session } from "@/lib/auth"
import { getQuorumAdminRows, getQuorumEventByKey } from "@/lib/quorum/google"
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
    expect(await response.json()).not.toHaveProperty("rows")
    expect((await PATCH(new Request(request, { method: "PATCH" }), context)).status).toBe(401)
    expect(getQuorumEventByKey).not.toHaveBeenCalled()
  })

  it("returns classified check-ins with abbreviated names and entered positions", async () => {
    const chair = attendee("chair", {
      name: "Jamie Ann O’Rourke Jr.",
      servicePosition: "area_officer",
      positionDetail: "Area 36 Chairperson",
      seatKey: "area-officer:area-chair",
    })
    vi.mocked(getQuorumAdminRows).mockResolvedValue([chair, attendee("excluded", { counted: false })])

    const response = await GET(request, context)
    expect(response.status).toBe(200)
    expect(response.headers.get("Cache-Control")).toContain("private, no-store")
    const data = await response.json()
    expect(data).toMatchObject({
      closed: false,
      canEdit: true,
      rows: [
        {
          displayName: "Jamie O.",
          servicePosition: "area_officer",
          positionDetail: "Area 36 Chairperson",
          hasVotingSeat: true,
          effectiveClassification: "voting",
        },
        { displayName: "Test A.", counted: false },
      ],
    })
    const body = JSON.stringify(data)
    for (const privateField of [chair.name, chair.email, chair.streetAddress, chair.phone, chair.seatKey]) {
      expect(body).not.toContain(privateField)
    }
    expect(data).toMatchObject({
      breakdown: {
        positions: { area_officer: { voting: 1, nonVoting: 0, total: 1 } },
        areaOffices: [{ label: "Area Chair", counts: { voting: 1, nonVoting: 0, total: 1 } }],
        totals: { voting: 1, nonVoting: 0, total: 1 },
      },
      rows: [
        { name: "Jamie O.", district: "4", homeGroup: "", email: "", seatKey: true, adminVotingOverride: false },
        { name: "Test A." },
      ],
    })
  })

  it("returns an abbreviated read-only roster for a closed event", async () => {
    vi.mocked(getQuorumAdminRows).mockResolvedValue([attendee("final")])
    vi.mocked(getQuorumEventByKey).mockResolvedValue({ ...event, status: "closed" })

    const response = await GET(request, context)
    expect(response.status).toBe(200)
    expect(response.headers.get("Cache-Control")).toContain("private, no-store")
    expect(await response.json()).toMatchObject({ closed: true, canEdit: false, rows: [{ displayName: "Test A.", district: "4" }] })
  })
})
