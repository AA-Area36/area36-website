// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { drizzle } from "drizzle-orm/d1"
import { eq } from "drizzle-orm"
import { createSqliteD1 } from "@/tests/helpers/sqlite-d1"
import * as schema from "@/lib/db/schema"
import { saveTreatmentNewcomer, saveTreatmentVolunteer } from "./submissions"
import { rankTreatmentContacts } from "./matching"
import { deleteTreatmentContact, deleteTreatmentRecipient, matchTreatmentRecipient, saveTreatmentContact, saveTreatmentRecipient, setTreatmentRecipientStatus } from "@/app/admin/treatment/actions"

const mocks = vi.hoisted(() => ({ getDb: vi.fn(), session: vi.fn() }))
vi.mock("@/lib/db", () => ({ getDb: mocks.getDb }))
vi.mock("@/lib/auth/guards", () => ({ requireTreatmentSession: mocks.session }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))

const volunteer = {
  firstName: "Grace", lastName: "Example", phone: "555-0101", email: "Grace@example.com",
  age: "45", gender: "Woman", city: "Saint Paul", zipCode: "55101", homeGroup: "Example Group",
  homeGroupCity: "Saint Paul", sobrietyDate: "2020-01-01", recaptchaToken: "verified",
}
const newcomer = {
  firstName: "Ada", lastName: "Example", phone: "555-0102", age: "40", gender: "Female",
  city: "Saint Paul", zipCode: "55101", dischargeDate: "2026-11-01", treatmentFacility: "Example Facility",
  treatmentFacilityPhone: "555-0103", treatmentFacilityAddress: "123 Example Street", recaptchaToken: "verified",
}
function form(values: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

let adapter: ReturnType<typeof createSqliteD1>
let db: ReturnType<typeof drizzle<typeof schema>>
beforeEach(async () => {
  adapter = createSqliteD1()
  adapter.sqlite.exec("PRAGMA foreign_keys = ON")
  adapter.migrate()
  db = drizzle(adapter.client, { schema })
  mocks.getDb.mockResolvedValue(db)
  mocks.session.mockResolvedValue({ user: { id: "coordinator", email: "treatment-coordinator@example.test" } })
  await db.insert(schema.users).values({ id: "coordinator", email: "treatment-coordinator@example.test" })
})
afterEach(() => { adapter.sqlite.close(); vi.clearAllMocks(); vi.unstubAllEnvs() })

async function seed() {
  await saveTreatmentVolunteer(volunteer)
  await saveTreatmentNewcomer(newcomer)
  const contact = await db.select().from(schema.treatmentContacts).get()
  const recipient = await db.select().from(schema.treatmentRecipients).get()
  return { contact: contact!, recipient: recipient! }
}

describe("Treatment TCP persistence and matching", () => {
  it("stores both public forms, deduplicates without overwriting, and keeps corrections separate", async () => {
    const correctionsBefore = await db.select().from(schema.correctionsContacts)
    const { contact, recipient } = await seed()
    await db.update(schema.treatmentContacts).set({ notes: "Coordinator note", active: false }).where(eq(schema.treatmentContacts.id, contact.id))
    await db.update(schema.treatmentRecipients).set({ status: "completed" }).where(eq(schema.treatmentRecipients.id, recipient.id))
    expect(await saveTreatmentVolunteer({ ...volunteer, email: "grace@EXAMPLE.com", city: "Different City" })).toBe(false)
    expect(await saveTreatmentNewcomer({ ...newcomer, city: "Different City" })).toBe(false)
    expect(await db.select().from(schema.treatmentContacts).get()).toMatchObject({ city: "Saint Paul", notes: "Coordinator note", active: false })
    expect(await db.select().from(schema.treatmentRecipients).get()).toMatchObject({ status: "completed", city: "Saint Paul" })
    expect(await db.select().from(schema.correctionsContacts)).toEqual(correctionsBefore)
    expect(await db.select().from(schema.treatmentContacts)).toHaveLength(1)
    expect(await db.select().from(schema.treatmentRecipients)).toHaveLength(1)
  })

  it("matches, rematches, completes, and reopens records with consistent history", async () => {
    const { contact, recipient } = await seed()
    const data = form({ recipientId: recipient.id, contactId: contact.id })
    await matchTreatmentRecipient(data)
    await matchTreatmentRecipient(data)
    expect(await db.select().from(schema.treatmentRecipients).get()).toMatchObject({ status: "pending" })
    expect(await db.select().from(schema.treatmentMatches).where(eq(schema.treatmentMatches.isActive, true))).toHaveLength(1)
    expect(await db.select().from(schema.treatmentMatches)).toHaveLength(2)
    await setTreatmentRecipientStatus(form({ recipientId: recipient.id, status: "completed" }))
    expect(await db.select().from(schema.treatmentRecipients).get()).toMatchObject({ status: "completed" })
    expect(await db.select().from(schema.treatmentMatches).where(eq(schema.treatmentMatches.isActive, true))).toHaveLength(0)
    await setTreatmentRecipientStatus(form({ recipientId: recipient.id, status: "unmatched" }))
    expect(await db.select().from(schema.treatmentRecipients).get()).toMatchObject({ status: "unmatched" })
  })

  it("matches through the explicit local development session without inventing an audit user", async () => {
    const { contact, recipient } = await seed()
    vi.stubEnv("NODE_ENV", "development")
    vi.stubEnv("LOCAL_ADMIN_BYPASS", "1")
    mocks.session.mockResolvedValue({ user: { id: "local-admin", email: "local-admin@area36.org" } })
    await matchTreatmentRecipient(form({ recipientId: recipient.id, contactId: contact.id }))
    expect(await db.select().from(schema.treatmentMatches).get()).toMatchObject({ matchedByUserId: null, isActive: true })
    expect(await db.select().from(schema.treatmentRecipients).get()).toMatchObject({ status: "pending" })
  })

  it("rejects inactive volunteers and rolls back a failed replacement match", async () => {
    const { contact, recipient } = await seed()
    await matchTreatmentRecipient(form({ recipientId: recipient.id, contactId: contact.id }))
    mocks.session.mockResolvedValue({ user: { id: "missing-user", email: "treatment-coordinator@example.test" } })
    await expect(matchTreatmentRecipient(form({ recipientId: recipient.id, contactId: contact.id }))).rejects.toThrow()
    expect(await db.select().from(schema.treatmentMatches).where(eq(schema.treatmentMatches.isActive, true))).toHaveLength(1)
    await db.update(schema.treatmentContacts).set({ active: false }).where(eq(schema.treatmentContacts.id, contact.id))
    await expect(matchTreatmentRecipient(form({ recipientId: recipient.id, contactId: contact.id }))).rejects.toThrow("active volunteer")
  })

  it("deletes a volunteer atomically, reopens their recipients, and cascades match history", async () => {
    const { contact, recipient } = await seed()
    await matchTreatmentRecipient(form({ recipientId: recipient.id, contactId: contact.id }))
    await deleteTreatmentContact(form({ id: contact.id }))
    expect(await db.select().from(schema.treatmentRecipients).get()).toMatchObject({ status: "unmatched" })
    expect(await db.select().from(schema.treatmentMatches)).toHaveLength(0)
    await deleteTreatmentRecipient(form({ id: recipient.id }))
    expect(await db.select().from(schema.treatmentRecipients)).toHaveLength(0)
  })

  it("checks separate permissions before every write", async () => {
    mocks.session.mockResolvedValue(null)
    for (const [action, permission] of [[saveTreatmentContact, "edit"], [saveTreatmentRecipient, "edit"], [matchTreatmentRecipient, "match"], [setTreatmentRecipientStatus, "match"], [deleteTreatmentContact, "delete"], [deleteTreatmentRecipient, "delete"]] as const) {
      await expect(action(new FormData())).rejects.toThrow("Unauthorized")
      expect(mocks.session).toHaveBeenLastCalledWith(permission)
    }
    expect(mocks.getDb).not.toHaveBeenCalled()
  })

  it("supports coordinator edits and rejects malformed data", async () => {
    const { contact, recipient } = await seed()
    await saveTreatmentContact(form({ ...volunteer, id: contact.id, active: "on", notes: "Updated contact" }))
    await saveTreatmentRecipient(form({ ...newcomer, id: recipient.id, notes: "Called facility" }))
    expect(await db.select().from(schema.treatmentContacts).get()).toMatchObject({ notes: "Updated contact", active: true })
    expect(await db.select().from(schema.treatmentRecipients).get()).toMatchObject({ notes: "Called facility" })
    await expect(saveTreatmentRecipient(form({ ...newcomer, dischargeDate: "2026-02-31" }))).rejects.toThrow()
    await expect(saveTreatmentContact(form({ ...volunteer, zipCode: "invalid" }))).rejects.toThrow()
  })

  it("ranks by location, gender aliases, and age and excludes inactive volunteers", async () => {
    const { contact, recipient } = await seed()
    const results = rankTreatmentContacts(recipient, [
      { ...contact, id: "distant", city: "Duluth", zipCode: "55802", age: 80, gender: "Male" },
      { ...contact, id: "inactive", active: false }, contact,
    ])
    expect(results.map((result) => result.contact.id)).toEqual([contact.id, "distant"])
    expect(results[0].reasons).toEqual(["Same ZIP", "Same city", "Same gender", "Similar age"])
  })

  it("keeps imported people sharing an email and does not overwrite them through a public resubmission", async () => {
    const { contact } = await seed()
    await db.insert(schema.treatmentContacts).values({ ...contact, id: "legacy-second", submissionKey: null, legacySourceId: "42", age: null })
    expect(await saveTreatmentVolunteer(volunteer)).toBe(false)
    expect(await db.select().from(schema.treatmentContacts)).toHaveLength(2)
    expect(await db.select().from(schema.treatmentContacts).where(eq(schema.treatmentContacts.id, "legacy-second")).get()).toMatchObject({ age: null, legacySourceId: "42" })
  })

  it("deduplicates a public resubmission against imported request identity without resetting its status", async () => {
    const { recipient } = await seed()
    await db.update(schema.treatmentRecipients).set({ legacySourceId: "9", submissionKey: null, status: "completed", notes: "Previous coordinator work" }).where(eq(schema.treatmentRecipients.id, recipient.id))
    expect(await saveTreatmentNewcomer({ ...newcomer, firstName: "ADA", treatmentFacility: "example facility" })).toBe(false)
    expect(await db.select().from(schema.treatmentRecipients)).toHaveLength(1)
    expect(await db.select().from(schema.treatmentRecipients).get()).toMatchObject({ status: "completed", notes: "Previous coordinator work", submissionKey: null })
  })

  it("lets coordinators edit incomplete legacy fields without inventing an email or age", async () => {
    const { contact, recipient } = await seed()
    await db.update(schema.treatmentContacts).set({ legacySourceId: "42", email: "", emailNormalized: "", age: null }).where(eq(schema.treatmentContacts.id, contact.id))
    await db.update(schema.treatmentRecipients).set({ legacySourceId: "9", age: null }).where(eq(schema.treatmentRecipients.id, recipient.id))
    await saveTreatmentContact(form({ ...volunteer, id: contact.id, email: "", age: "", homeGroup: "", homeGroupCity: "", sobrietyDate: "", active: "on", notes: "Called volunteer" }))
    await saveTreatmentRecipient(form({ ...newcomer, id: recipient.id, age: "", treatmentFacilityPhone: "", treatmentFacilityAddress: "", notes: "Called facility" }))
    expect(await db.select().from(schema.treatmentContacts).get()).toMatchObject({ email: "", age: null, notes: "Called volunteer" })
    expect(await db.select().from(schema.treatmentRecipients).get()).toMatchObject({ age: null, notes: "Called facility" })
  })

  it("excludes summary-only contacts and gives unknown fields no matching score", async () => {
    const { contact, recipient } = await seed()
    const unknown = { ...contact, age: null, city: "", zipCode: "", gender: "" }
    const results = rankTreatmentContacts({ ...recipient, age: null, city: "", zipCode: "", gender: "" }, [unknown, { ...contact, id: "incomplete", sourceIncomplete: true }])
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ score: 0, reasons: [] })
    await db.update(schema.treatmentContacts).set({ sourceIncomplete: true, legacySourceId: "319" }).where(eq(schema.treatmentContacts.id, contact.id))
    await expect(matchTreatmentRecipient(form({ recipientId: recipient.id, contactId: contact.id }))).rejects.toThrow("complete source details")
    await expect(saveTreatmentContact(form({ ...volunteer, id: contact.id, active: "on" }))).rejects.toThrow("before activating")
  })
})
