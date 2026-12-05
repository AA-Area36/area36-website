import { fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { GET } from "@/app/api/quorum/[eventKey]/admin/attendees/route"
import { getSession } from "@/lib/auth"
import { getQuorumAdminRows, getQuorumCountingRows, getQuorumEventByKey } from "@/lib/quorum/google"
import type { QuorumAdminRow, QuorumEvent } from "@/lib/quorum/types"
import QuorumDashboardPage from "./page"

vi.mock("@/lib/auth", () => ({ getSession: vi.fn() }))
vi.mock("@/lib/quorum/google", () => ({
  getQuorumAdminRows: vi.fn(),
  getQuorumCountingRows: vi.fn(),
  getQuorumEventByKey: vi.fn(),
}))

const event: QuorumEvent = {
  eventKey: "quorumEvent123",
  spreadsheetId: "private-sheet",
  title: "Test Area Assembly",
  eventDate: "2026-12-05",
  status: "open",
  quorumTarget: 1,
  featured: false,
}
const context = { params: Promise.resolve({ eventKey: event.eventKey }) }
const attendancePath = `/api/quorum/${event.eventKey}/admin/attendees`
const row: QuorumAdminRow = {
  submissionId: "test-submission",
  submittedAt: "2026-12-05T15:00:00.000Z",
  servicePosition: "area_officer",
  positionDetail: "Area Chairperson",
  isAlternate: false,
  seatKey: "area-officer:chairperson",
  adminVotingOverride: "",
  counted: true,
  sheetRowNumber: 2,
  name: "Test Attendee",
  district: "4",
  homeGroup: "Test Group",
  email: "attendee@example.invalid",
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
}

describe("quorum dashboard attendance", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(getSession).mockResolvedValue({
      user: { id: "admin", email: "admin@example.invalid", isAreaAdmin: true, districtAdminFor: [] },
      expires: "2099-12-05T00:00:00.000Z",
    })
    vi.mocked(getQuorumEventByKey).mockResolvedValue(event)
    vi.mocked(getQuorumAdminRows).mockResolvedValue([row])
    vi.mocked(getQuorumCountingRows).mockResolvedValue([row])
    vi.stubGlobal("fetch", vi.fn((url: string) => {
      expect(url).toBe(attendancePath)
      return GET(new Request(`https://area36.org${url}`), context)
    }))
  })

  afterEach(() => vi.unstubAllGlobals())

  it("renders role counts without requesting the roster for signed-out visitors", async () => {
    vi.mocked(getSession).mockResolvedValue(null)
    render(await QuorumDashboardPage(context))

    expect(screen.getByText("Quorum has been met")).toBeVisible()
    const breakdown = screen.getByRole("table", { name: "Attendance by service position" })
    const chair = within(breakdown).getByRole("rowheader", { name: "Area Chair" }).closest("tr")!
    expect(within(chair).getAllByRole("cell").map((cell) => cell.textContent)).toEqual(["1", "0", "1"])
    expect(screen.queryByRole("link", { name: "Admin attendee list" })).not.toBeInTheDocument()
    expect(screen.queryByText("Test A.")).not.toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })

  it("recovers from a load failure and clears live attendance when admin access ends", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }))
    render(await QuorumDashboardPage(context))

    expect(screen.getByRole("link", { name: "Admin attendee list" })).toHaveAttribute("href", "#quorum-roster")
    await screen.findByText("Could not refresh attendance. Try refreshing again.")
    fireEvent.click(screen.getByRole("button", { name: "Refresh attendance" }))
    const roster = await screen.findByRole("table", { name: "Admin attendee list" })
    expect(within(roster).getByText("Test A.")).toBeVisible()
    expect(within(roster).getByText("Area Chairperson")).toBeVisible()
    expect(screen.queryByText(row.name)).not.toBeInTheDocument()

    vi.mocked(getSession).mockResolvedValue(null)
    fireEvent.click(screen.getByRole("button", { name: "Refresh attendance" }))
    await screen.findByText("Sign in with an Area admin account to view attendance.")
    expect(roster).not.toBeInTheDocument()
    expect(screen.queryByText("Test A.")).not.toBeInTheDocument()
    expect(screen.getByRole("table", { name: "Attendance by service position" })).toBeVisible()
  })

  it("shows final counts and a read-only admin roster for closed events", async () => {
    vi.mocked(getQuorumEventByKey).mockResolvedValue({ ...event, status: "closed" })
    render(await QuorumDashboardPage(context))

    expect(await screen.findByRole("table", { name: "Final attendance by service position" })).toBeVisible()
    const roster = await screen.findByRole("table", { name: "Admin attendee list" })
    expect(within(roster).getByText("Test A.")).toBeVisible()
    expect(within(roster).getByRole("cell", { name: "District 4" })).toBeVisible()
    expect(within(roster).queryByRole("button", { name: /Correct/ })).not.toBeInTheDocument()
  })

  it("groups the searchable admin list by service position on demand", async () => {
    const gsr = { ...row, servicePosition: "gsr" as const, positionDetail: "" }
    vi.mocked(getQuorumAdminRows).mockResolvedValue([
      { ...gsr, submissionId: "first", name: "Riley Green", district: "12", seatKey: "gsr:12:morning" },
      row,
      { ...gsr, submissionId: "second", name: "Drew Gray", district: "dont_know", seatKey: "gsr:dont-know:evening" },
    ])
    render(await QuorumDashboardPage(context))
    const roster = await screen.findByRole("table", { name: "Admin attendee list" })
    const button = screen.getByRole("button", { name: "Group by position" })
    const groupLabels = () => Array.from(roster.querySelectorAll('th[scope="rowgroup"]'), (heading) => heading.textContent)

    expect(groupLabels()).toEqual([])
    fireEvent.click(button)
    expect(button).toHaveAttribute("aria-pressed", "true")
    expect(groupLabels()).toEqual(["GSR", "Area Officer"])
    const gsrGroup = roster.querySelector("tbody")!
    expect(within(gsrGroup).getByText("Riley G.")).toBeVisible()
    expect(within(gsrGroup).getByText("Drew G.")).toBeVisible()
    expect(within(gsrGroup).getByText("Don’t know")).toBeVisible()

    const search = screen.getByRole("textbox", { name: "Search attendees" })
    fireEvent.change(search, { target: { value: "District 12" } })
    expect(groupLabels()).toEqual(["GSR"])
    expect(within(roster).getByText("Riley G.")).toBeVisible()
    expect(within(roster).queryByText("Drew G.")).not.toBeInTheDocument()

    fireEvent.change(search, { target: { value: "Chairperson" } })
    expect(groupLabels()).toEqual(["Area Officer"])
    expect(within(roster).getByText("Test A.")).toBeVisible()
    fireEvent.click(button)
    expect(button).toHaveAttribute("aria-pressed", "false")
    expect(groupLabels()).toEqual([])
    expect(within(roster).getByText("Test A.")).toBeVisible()
  })
})
