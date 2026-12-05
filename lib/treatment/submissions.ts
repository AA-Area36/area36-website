import { getDb } from "@/lib/db"
import { and, eq, sql } from "drizzle-orm"
import { treatmentContacts, treatmentRecipients } from "@/lib/db/schema"
import { newcomerFormSchema, volunteerFormSchema, type NewcomerFormData, type VolunteerFormData } from "@/lib/schemas/treatment-tcp"

export async function saveTreatmentVolunteer(data: VolunteerFormData): Promise<boolean> {
  const db = await getDb()
  const fields = volunteerFormSchema.omit({ recaptchaToken: true }).parse(data)
  const emailNormalized = fields.email.toLowerCase()
  // Imported people may share an email. An anonymous form must never replace
  // them or reactivate an existing person; coordinators resolve changes.
  const existing = await db.select({ id: treatmentContacts.id }).from(treatmentContacts)
    .where(eq(treatmentContacts.emailNormalized, emailNormalized)).limit(1).get()
  if (existing) return false
  const inserted = await db.insert(treatmentContacts).values({
    ...fields,
    id: crypto.randomUUID(),
    age: Number(fields.age),
    emailNormalized,
    submissionKey: emailNormalized,
  }).onConflictDoNothing({ target: treatmentContacts.submissionKey }).returning({ id: treatmentContacts.id })
  return inserted.length > 0
}

export async function saveTreatmentNewcomer(data: NewcomerFormData): Promise<boolean> {
  const db = await getDb()
  const fields = newcomerFormSchema.omit({ recaptchaToken: true }).parse(data)
  // An identical public resubmission must not reset a coordinator's work.
  const identity = [fields.firstName, fields.lastName, fields.phone, fields.dischargeDate, fields.treatmentFacility]
    .map((value) => value.trim().toLowerCase())
  // Legacy requests have source IDs rather than public submission hashes.
  // Match the same five identity fields before inserting a public resubmission.
  const existing = await db.select({ id: treatmentRecipients.id }).from(treatmentRecipients).where(and(
    sql`lower(trim(${treatmentRecipients.firstName})) = ${identity[0]}`,
    sql`lower(trim(${treatmentRecipients.lastName})) = ${identity[1]}`,
    sql`lower(trim(${treatmentRecipients.phone})) = ${identity[2]}`,
    sql`lower(trim(${treatmentRecipients.dischargeDate})) = ${identity[3]}`,
    sql`lower(trim(${treatmentRecipients.treatmentFacility})) = ${identity[4]}`,
  )).limit(1).get()
  if (existing) return false
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(identity)))
  const submissionKey = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
  const inserted = await db.insert(treatmentRecipients).values({
    ...fields,
    id: crypto.randomUUID(),
    age: Number(fields.age),
    submissionKey,
  }).onConflictDoNothing({ target: treatmentRecipients.submissionKey }).returning({ id: treatmentRecipients.id })
  return inserted.length > 0
}
