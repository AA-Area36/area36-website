"use server"

import { and, eq, inArray } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { requireTreatmentSession } from "@/lib/auth/guards"
import { isLocalAdminBypassEnabled } from "@/lib/auth/dev-bypass"
import { getDb } from "@/lib/db"
import { treatmentContacts, treatmentMatches, treatmentRecipients, treatmentRecipientStatuses } from "@/lib/db/schema"
import { legacyContactEditSchema, legacyRecipientEditSchema, newcomerFormSchema, volunteerFormSchema } from "@/lib/schemas/treatment-tcp"

const notesSchema = z.string().trim().max(4000)
const idSchema = z.string().trim().min(1).max(120)

async function authorize(permission: "edit" | "match" | "delete") {
  const session = await requireTreatmentSession(permission)
  if (!session?.user?.id) throw new Error("Unauthorized")
  return session
}

export async function saveTreatmentContact(formData: FormData) {
  await authorize("edit")
  const id = formData.get("id") ? idSchema.parse(formData.get("id")) : null
  const db = await getDb()
  const current = id ? await db.select().from(treatmentContacts).where(eq(treatmentContacts.id, id)).get() : null
  if (id && !current) throw new Error("Record not found")
  const schema = current?.legacySourceId ? legacyContactEditSchema : volunteerFormSchema.omit({ recaptchaToken: true })
  const data = schema.parse(Object.fromEntries(formData))
  if (current?.sourceIncomplete && formData.get("active") === "on") throw new Error("Recover this source record before activating it.")
  const values = {
    ...data,
    age: data.age ? Number(data.age) : null,
    emailNormalized: data.email.toLowerCase(),
    notes: notesSchema.parse(formData.get("notes") ?? ""),
    active: formData.get("active") === "on",
    updatedAt: new Date().toISOString(),
  }
  if (id) {
    await db.update(treatmentContacts).set(values).where(eq(treatmentContacts.id, id))
  } else {
    await db.insert(treatmentContacts).values({ ...values, id: crypto.randomUUID() })
  }
  revalidatePath("/admin/treatment")
}

export async function saveTreatmentRecipient(formData: FormData) {
  await authorize("edit")
  const id = formData.get("id") ? idSchema.parse(formData.get("id")) : null
  const db = await getDb()
  const current = id ? await db.select().from(treatmentRecipients).where(eq(treatmentRecipients.id, id)).get() : null
  if (id && !current) throw new Error("Record not found")
  const schema = current?.legacySourceId ? legacyRecipientEditSchema : newcomerFormSchema.omit({ recaptchaToken: true })
  const data = schema.parse(Object.fromEntries(formData))
  const values = {
    ...data,
    age: data.age ? Number(data.age) : null,
    notes: notesSchema.parse(formData.get("notes") ?? ""),
    updatedAt: new Date().toISOString(),
  }
  if (id) {
    await db.update(treatmentRecipients).set(values).where(eq(treatmentRecipients.id, id))
  } else {
    await db.insert(treatmentRecipients).values({ ...values, id: crypto.randomUUID() })
  }
  revalidatePath("/admin/treatment")
}

export async function matchTreatmentRecipient(formData: FormData) {
  const session = await authorize("match")
  const recipientId = idSchema.parse(formData.get("recipientId"))
  const contactId = idSchema.parse(formData.get("contactId"))
  const db = await getDb()
  const [contact, recipient] = await Promise.all([
    db.select().from(treatmentContacts).where(and(eq(treatmentContacts.id, contactId), eq(treatmentContacts.active, true))).get(),
    db.select().from(treatmentRecipients).where(eq(treatmentRecipients.id, recipientId)).get(),
  ])
  if (!contact || contact.sourceIncomplete || !recipient) throw new Error("Choose an active volunteer with complete source details and an existing newcomer.")
  const now = new Date().toISOString()
  // The explicitly enabled development session has no persisted Auth.js user.
  // Real authenticated sessions must still satisfy the audit-user foreign key.
  const matchedByUserId = session.user.id === "local-admin" && await isLocalAdminBypassEnabled() ? null : session.user.id
  // D1 batch is atomic: a failed match must preserve the previous assignment.
  await db.batch([
    db.update(treatmentMatches).set({ isActive: false })
      .where(and(eq(treatmentMatches.recipientId, recipientId), eq(treatmentMatches.isActive, true))),
    db.insert(treatmentMatches).values({ id: crypto.randomUUID(), recipientId, contactId, matchedByUserId }),
    db.update(treatmentRecipients).set({ status: "pending", updatedAt: now }).where(eq(treatmentRecipients.id, recipientId)),
  ])
  revalidatePath("/admin/treatment")
}

export async function setTreatmentRecipientStatus(formData: FormData) {
  await authorize("match")
  const recipientId = idSchema.parse(formData.get("recipientId"))
  const status = z.enum(treatmentRecipientStatuses).exclude(["pending"]).parse(formData.get("status"))
  const db = await getDb()
  const now = new Date().toISOString()
  await db.batch([
    db.update(treatmentMatches).set({ isActive: false, completedAt: status === "completed" ? now : null })
      .where(and(eq(treatmentMatches.recipientId, recipientId), eq(treatmentMatches.isActive, true))),
    db.update(treatmentRecipients).set({ status, updatedAt: now }).where(eq(treatmentRecipients.id, recipientId)),
  ])
  revalidatePath("/admin/treatment")
}

export async function deleteTreatmentContact(formData: FormData) {
  await authorize("delete")
  const contactId = idSchema.parse(formData.get("id"))
  const db = await getDb()
  await db.batch([
    db.update(treatmentRecipients).set({ status: "unmatched", updatedAt: new Date().toISOString() })
      .where(inArray(treatmentRecipients.id,
        db.select({ id: treatmentMatches.recipientId }).from(treatmentMatches)
          .where(and(eq(treatmentMatches.contactId, contactId), eq(treatmentMatches.isActive, true))))),
    db.delete(treatmentContacts).where(eq(treatmentContacts.id, contactId)),
  ])
  revalidatePath("/admin/treatment")
}

export async function deleteTreatmentRecipient(formData: FormData) {
  await authorize("delete")
  const id = idSchema.parse(formData.get("id"))
  const db = await getDb()
  await db.delete(treatmentRecipients).where(eq(treatmentRecipients.id, id))
  revalidatePath("/admin/treatment")
}
