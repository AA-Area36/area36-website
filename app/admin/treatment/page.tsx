import { asc, desc, eq } from "drizzle-orm"
import { redirect } from "next/navigation"
import { requireTreatmentSession } from "@/lib/auth/guards"
import { getEffectivePermissions } from "@/lib/auth/rbac"
import { getDb } from "@/lib/db"
import { treatmentContacts, treatmentFacilities, treatmentLegacyReportRows, treatmentMatches, treatmentRecipients } from "@/lib/db/schema"
import { TreatmentAdminClient } from "./treatment-admin-client"

export const dynamic = "force-dynamic"

export default async function TreatmentAdminPage() {
  const session = await requireTreatmentSession("view")
  if (!session) redirect("/admin/login?callbackUrl=/admin/treatment")
  const db = await getDb()
  const [contacts, recipients, matches, facilities, legacyReportRows, permissions] = await Promise.all([
    db.select().from(treatmentContacts).orderBy(desc(treatmentContacts.active), asc(treatmentContacts.lastName)).all(),
    db.select().from(treatmentRecipients).orderBy(desc(treatmentRecipients.createdAt)).all(),
    db.select().from(treatmentMatches).where(eq(treatmentMatches.isActive, true)).all(),
    db.select().from(treatmentFacilities).orderBy(asc(treatmentFacilities.name)).all(),
    db.select().from(treatmentLegacyReportRows).orderBy(asc(treatmentLegacyReportRows.sourceRow)).all(),
    getEffectivePermissions(session),
  ])
  return <TreatmentAdminClient contacts={contacts} recipients={recipients} matches={matches} facilities={facilities} legacyReportRows={legacyReportRows}
    canEdit={permissions.has("treatment:edit")} canMatch={permissions.has("treatment:match")}
    canDelete={permissions.has("treatment:delete")} canExport={permissions.has("treatment:export")} />
}
