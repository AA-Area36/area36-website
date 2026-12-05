import { beforeEach, describe, expect, it, vi } from "vitest"

const { getCloudflareContextMock, getGmailCredentialsMock, sendEmailMock, saveNewcomerMock, saveVolunteerMock, rateLimitMock, recaptchaMock } = vi.hoisted(() => ({
  getCloudflareContextMock: vi.fn(),
  getGmailCredentialsMock: vi.fn(),
  sendEmailMock: vi.fn(),
  saveNewcomerMock: vi.fn(),
  saveVolunteerMock: vi.fn(),
  rateLimitMock: vi.fn(),
  recaptchaMock: vi.fn(),
}))

vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: getCloudflareContextMock,
}))
vi.mock("@/lib/gmail/client", () => ({
  getGmailCredentials: getGmailCredentialsMock,
  sendEmail: sendEmailMock,
}))
vi.mock("@/lib/security/rate-limit", () => ({
  checkRateLimit: rateLimitMock,
  getClientIp: vi.fn().mockResolvedValue("127.0.0.1"),
}))
vi.mock("@/lib/security/recaptcha", () => ({ verifyRecaptcha: recaptchaMock }))
vi.mock("@/lib/treatment/submissions", () => ({
  saveTreatmentNewcomer: saveNewcomerMock,
  saveTreatmentVolunteer: saveVolunteerMock,
}))

import { submitNewcomerForm, submitVolunteerForm } from "./actions"

const newcomer = {
  firstName: "Ada",
  lastName: "Member",
  phone: "555-0100",
  age: "40",
  gender: "Woman",
  dischargeDate: "2026-08-15",
  city: "Minneapolis",
  zipCode: "55401",
  treatmentFacility: "Example Facility",
  treatmentFacilityPhone: "555-0101",
  treatmentFacilityAddress: "123 Main St",
  recaptchaToken: "",
}

const volunteer = {
  firstName: "Grace",
  lastName: "Member",
  phone: "555-0102",
  email: "grace@example.com",
  age: "45",
  gender: "Woman",
  city: "Saint Paul",
  zipCode: "55101",
  homeGroup: "Example Group",
  homeGroupCity: "Saint Paul",
  sobrietyDate: "2020-01-01",
  recaptchaToken: "",
}

const savedWithoutNotification =
  "Your sign up has been saved, but we could not notify the coordinator. Please contact ttcc@area36.org; you do not need to submit again."

describe("Treatment TCP delivery outcomes", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv("NODE_ENV", "development")
    getCloudflareContextMock.mockResolvedValue({ env: {} })
    getGmailCredentialsMock.mockReturnValue({ senderEmail: "test@example.com" })
    saveNewcomerMock.mockResolvedValue(true)
    saveVolunteerMock.mockResolvedValue(true)
    rateLimitMock.mockResolvedValue({ ok: true })
    recaptchaMock.mockResolvedValue({ success: true })
    vi.spyOn(console, "error").mockImplementation(() => undefined)
  })

  it("preserves a saved newcomer when both email deliveries fail", async () => {
    sendEmailMock.mockResolvedValue({ success: false, error: "rejected" })

    await expect(submitNewcomerForm(newcomer)).resolves.toMatchObject({
      success: true,
      message: savedWithoutNotification,
    })
    expect(sendEmailMock).toHaveBeenCalledTimes(2)
  })

  it("saves staging submissions without sending coordinator notifications", async () => {
    getCloudflareContextMock.mockResolvedValue({ env: { TREATMENT_NOTIFICATIONS_ENABLED: "0" } })
    await expect(submitNewcomerForm(newcomer)).resolves.toMatchObject({ success: true, outcome: "saved-without-notification" })
    await expect(submitVolunteerForm(volunteer)).resolves.toMatchObject({ success: true, outcome: "saved-without-notification" })
    expect(saveNewcomerMock).toHaveBeenCalledTimes(1)
    expect(saveVolunteerMock).toHaveBeenCalledTimes(1)
    expect(sendEmailMock).not.toHaveBeenCalled()
  })

  it("reports success when one newcomer recipient accepts the message", async () => {
    sendEmailMock
      .mockResolvedValueOnce({ success: false, error: "rejected" })
      .mockResolvedValueOnce({ success: true })

    await expect(submitNewcomerForm(newcomer)).resolves.toMatchObject({ success: true })
    expect(sendEmailMock).toHaveBeenCalledTimes(2)
  })

  it("continues after one volunteer delivery throws and succeeds on the other", async () => {
    sendEmailMock
      .mockRejectedValueOnce(new Error("network failure"))
      .mockResolvedValueOnce({ success: true })

    await expect(submitVolunteerForm(volunteer)).resolves.toMatchObject({ success: true })
    expect(sendEmailMock).toHaveBeenCalledTimes(2)
  })

  it("preserves a saved volunteer when every email delivery throws", async () => {
    sendEmailMock.mockRejectedValue(new Error("network failure"))

    await expect(submitVolunteerForm(volunteer)).resolves.toMatchObject({
      success: true,
      message: savedWithoutNotification,
    })
    expect(sendEmailMock).toHaveBeenCalledTimes(2)
  })

  it("does not send emails when persistence fails", async () => {
    saveNewcomerMock.mockRejectedValue(new Error("Database unavailable"))
    await expect(submitNewcomerForm(newcomer)).resolves.toMatchObject({ success: false })
    expect(sendEmailMock).not.toHaveBeenCalled()
  })

  it("does not re-notify for a duplicate volunteer", async () => {
    saveVolunteerMock.mockResolvedValue(false)
    await expect(submitVolunteerForm(volunteer)).resolves.toMatchObject({ success: true })
    expect(sendEmailMock).not.toHaveBeenCalled()
  })

  it("requires rate limiting and reCAPTCHA before saving", async () => {
    rateLimitMock.mockResolvedValueOnce({ ok: false })
    await expect(submitNewcomerForm(newcomer)).resolves.toMatchObject({ success: false })
    expect(saveNewcomerMock).not.toHaveBeenCalled()
    recaptchaMock.mockResolvedValueOnce({ success: false, error: "Verification rejected" })
    await expect(submitVolunteerForm(volunteer)).resolves.toMatchObject({ success: false })
    expect(saveVolunteerMock).not.toHaveBeenCalled()
  })

  it("treats email setup failure as notification failure after saving", async () => {
    getGmailCredentialsMock.mockImplementationOnce(() => { throw new Error("Missing credentials") })
    await expect(submitVolunteerForm(volunteer)).resolves.toMatchObject({ success: true, outcome: "saved-without-notification", message: savedWithoutNotification })
    expect(saveVolunteerMock).toHaveBeenCalledOnce()
  })
})
