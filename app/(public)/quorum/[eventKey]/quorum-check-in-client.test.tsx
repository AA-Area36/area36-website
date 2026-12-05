import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { QUORUM_RECEIPT_TTL_MS } from "@/lib/quorum/constants"
import type { QuorumCheckInSummary } from "@/lib/quorum/types"
import { QuorumCheckInClient } from "./quorum-check-in-client"

const { executeRecaptcha, restoreQuorumCheckIn, saveQuorumCheckInEdit, submitQuorumRegistration } = vi.hoisted(() => ({
  executeRecaptcha: vi.fn(),
  restoreQuorumCheckIn: vi.fn(),
  saveQuorumCheckInEdit: vi.fn(),
  submitQuorumRegistration: vi.fn(),
}))
vi.mock("react-google-recaptcha-v3", () => ({ useGoogleReCaptcha: () => ({ executeRecaptcha }) }))
vi.mock("./actions", () => ({ restoreQuorumCheckIn, saveQuorumCheckInEdit, submitQuorumRegistration }))

const event = { eventKey: "syntheticKey01", title: "Synthetic assembly", eventDate: "2026-09-06", status: "open" as const }
const key = `quorum-receipt:${event.eventKey}`
const checkIn: QuorumCheckInSummary = {
  name: "Synthetic Attendee",
  district: "dont_know",
  servicePosition: "general_member",
  positionDetail: "",
  representation: "primary",
  votingStatus: "non_voting",
  canEdit: true,
}

async function choose(name: string, option: string) {
  fireEvent.keyDown(await screen.findByRole("combobox", { name }), { key: "ArrowDown" })
  fireEvent.click(await screen.findByRole("option", { name: option }))
}

describe("quorum check-in accessibility and submission", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    localStorage.clear()
    sessionStorage.clear()
    executeRecaptcha.mockResolvedValue("synthetic-security-token")
    submitQuorumRegistration.mockResolvedValue({ success: true, checkIn, expiresAt: Date.now() + QUORUM_RECEIPT_TTL_MS })
    restoreQuorumCheckIn.mockResolvedValue({ status: "found", checkIn })
    Element.prototype.scrollIntoView = vi.fn()
  })

  it("associates required field errors and focuses a readable summary", async () => {
    render(<QuorumCheckInClient event={event} />)
    const name = await screen.findByRole("textbox", { name: "First and last name" })
    expect(name).toBeRequired()
    expect(screen.getByRole("combobox", { name: "Newsletter delivery" })).toHaveAttribute("aria-required", "true")
    fireEvent.submit(name.closest("form")!)
    const summary = await screen.findByRole("alert")
    expect(summary).toHaveTextContent("First and last name are required")
    await waitFor(() => expect(summary).toHaveFocus())
    expect(name).toHaveAttribute("aria-invalid", "true")
    expect(name).toHaveAccessibleDescription("First and last name are required")
    expect(screen.getByRole("combobox", { name: "Newsletter delivery" })).toHaveAccessibleDescription("Choose how you would like to receive The Pigeon")
    expect(executeRecaptcha).not.toHaveBeenCalled()
    expect(submitQuorumRegistration).not.toHaveBeenCalled()
  })

  it("exposes and validates conditionally required service details", async () => {
    render(<QuorumCheckInClient event={event} />)
    await choose("Newsletter delivery", "Neither")
    await choose("Service position", "Area Officer")
    const office = screen.getByRole("textbox", { name: "Area office" })
    expect(office).toBeRequired()
    fireEvent.submit(office.closest("form")!)
    await waitFor(() => expect(office).toHaveAccessibleDescription("Enter the Area office"))
  })

  it("acquires a token before final validation and submits only once", async () => {
    let resolveToken: (token: string) => void = () => undefined
    executeRecaptcha.mockReturnValue(new Promise<string>((resolve) => { resolveToken = resolve }))
    const page = render(<QuorumCheckInClient event={event} />)
    await screen.findByRole("textbox", { name: "First and last name" })
    const values = {
      "First and last name": "Synthetic Attendee",
      "Home group": "Synthetic Group",
      "Personal email": "audit@example.invalid",
      "Phone number": "5550100123",
      "Street address": "123 Example Street",
      City: "Example",
      State: "MN",
      ZIP: "55101",
    }
    for (const [name, value] of Object.entries(values)) {
      fireEvent.change(screen.getByRole("textbox", { name }), { target: { value } })
    }
    await choose("Newsletter delivery", "Neither")
    const form = screen.getByRole("textbox", { name: "First and last name" }).closest("form")!
    fireEvent.submit(form)
    await waitFor(() => expect(executeRecaptcha).toHaveBeenCalledTimes(1))
    fireEvent.submit(form)
    expect(submitQuorumRegistration).not.toHaveBeenCalled()
    resolveToken("synthetic-security-token")
    await screen.findByRole("heading", { name: "You’re checked in" })
    await waitFor(() => expect(screen.getByRole("heading", { name: "You’re checked in" })).toHaveFocus())
    expect(screen.getByText("Synthetic Attendee")).toBeVisible()
    expect(screen.getByText("Non-voting")).toBeVisible()
    const receipt = JSON.parse(localStorage.getItem(key)!)
    expect(Object.keys(receipt).sort()).toEqual(["expiresAt", "receiptKey", "submissionId"])
    page.unmount()
    render(<QuorumCheckInClient event={event} />)
    await screen.findByRole("heading", { name: "You’re checked in" })
    expect(restoreQuorumCheckIn).toHaveBeenCalledWith(event.eventKey, receipt.receiptKey)
    expect(screen.queryByRole("textbox", { name: "First and last name" })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Submit a new check-in" }))
    await waitFor(() => expect(screen.getByRole("textbox", { name: "First and last name" })).toHaveFocus())
    expect(localStorage.getItem(key)).toBeNull()
    expect(saveQuorumCheckInEdit).not.toHaveBeenCalled()
    expect(submitQuorumRegistration).toHaveBeenCalledTimes(1)
    expect(submitQuorumRegistration).toHaveBeenCalledWith(event.eventKey, expect.objectContaining({ recaptchaToken: "synthetic-security-token", newsletterDelivery: "neither" }), receipt.submissionId, receipt.receiptKey)
  })

  it("edits the saved check-in and displays the revised voting status", async () => {
    const receiptKey = "r".repeat(32)
    localStorage.setItem(key, JSON.stringify({ submissionId: "s".repeat(18), receiptKey, expiresAt: Date.now() + QUORUM_RECEIPT_TTL_MS }))
    saveQuorumCheckInEdit.mockResolvedValue({
      success: true,
      checkIn: { ...checkIn, name: "Corrected Attendee", district: "12", servicePosition: "gsr", votingStatus: "voting" },
    })
    render(<QuorumCheckInClient event={event} />)
    fireEvent.click(await screen.findByRole("button", { name: "Edit check-in" }))
    fireEvent.change(screen.getByRole("textbox", { name: "First and last name" }), { target: { value: "Corrected Attendee" } })
    fireEvent.change(screen.getByRole("combobox", { name: "District" }), { target: { value: "12" } })
    fireEvent.change(screen.getByRole("combobox", { name: "Service position" }), { target: { value: "gsr" } })
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))

    expect(await screen.findByText("Corrected Attendee")).toBeVisible()
    expect(screen.getByText("District 12")).toBeVisible()
    expect(screen.getByText("Voting")).toBeVisible()
    expect(saveQuorumCheckInEdit).toHaveBeenCalledWith(event.eventKey, receiptKey, {
      name: "Corrected Attendee", district: "12", servicePosition: "gsr", positionDetail: "", representation: "primary",
    })
    expect(submitQuorumRegistration).not.toHaveBeenCalled()
  })

  it("clears an expired local receipt before opening a new form", async () => {
    localStorage.setItem(key, JSON.stringify({ submissionId: "s".repeat(18), receiptKey: "r".repeat(32), expiresAt: Date.now() - 1 }))
    render(<QuorumCheckInClient event={event} />)
    expect(await screen.findByRole("textbox", { name: "First and last name" })).toBeVisible()
    expect(localStorage.getItem(key)).toBeNull()
    expect(restoreQuorumCheckIn).not.toHaveBeenCalled()
  })
})
