"use client"

import { useMemo, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Download, Loader2, Plus, Search, Stethoscope, UsersRound } from "lucide-react"
import { toast } from "sonner"
import type { TreatmentContact, TreatmentFacility, TreatmentLegacyData, TreatmentLegacyReportRow, TreatmentMatch, TreatmentRecipient } from "@/lib/db/schema"
import { rankTreatmentContacts } from "@/lib/treatment/matching"
import { downloadSpreadsheet } from "@/lib/export/xlsx"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { deleteTreatmentContact, deleteTreatmentRecipient, matchTreatmentRecipient, saveTreatmentContact, saveTreatmentRecipient, setTreatmentRecipientStatus } from "./actions"

type Props = {
  contacts: TreatmentContact[]
  recipients: TreatmentRecipient[]
  matches: TreatmentMatch[]
  facilities: TreatmentFacility[]
  legacyReportRows: TreatmentLegacyReportRow[]
  canEdit: boolean
  canMatch: boolean
  canDelete: boolean
  canExport: boolean
}
type Kind = "contacts" | "recipients"
type Field = { key: string; label: string; type?: string; maxLength?: number }
const sharedFields: Field[] = [
  { key: "firstName", label: "First name", maxLength: 120 },
  { key: "lastName", label: "Last name", maxLength: 120 },
  { key: "phone", label: "Phone", type: "tel", maxLength: 40 },
  { key: "age", label: "Age", type: "number" },
  { key: "gender", label: "Gender", maxLength: 80 },
  { key: "city", label: "City after discharge", maxLength: 120 },
  { key: "zipCode", label: "ZIP code", maxLength: 10 },
]
const contactFields: Field[] = [
  ...sharedFields.map((field) => field.key === "city" ? { ...field, label: "City" } : field),
  { key: "email", label: "Email", type: "email", maxLength: 254 },
  { key: "homeGroup", label: "Home group", maxLength: 200 },
  { key: "homeGroupCity", label: "Home group city", maxLength: 120 },
  { key: "sobrietyDate", label: "Sobriety date", type: "date" },
]
const recipientFields: Field[] = [
  ...sharedFields,
  { key: "dischargeDate", label: "Discharge date", type: "date" },
  { key: "treatmentFacility", label: "Treatment facility", maxLength: 200 },
  { key: "treatmentFacilityPhone", label: "Facility phone", type: "tel", maxLength: 40 },
  { key: "treatmentFacilityAddress", label: "Facility address", maxLength: 500 },
]

function valueFor(record: TreatmentContact | TreatmentRecipient | null, key: string): string {
  if (!record) return ""
  const value = record[key as keyof typeof record]
  return value == null ? "" : String(value)
}

const legacyLabels: Record<string, string> = {
  first: "First name", last: "Last name", dob: "Birth year or age (original value)",
  groupaddress: "Street address", groupcity: "City", groupstate: "State", groupcounty: "County", groupzip: "ZIP (original value)",
  phone: "Primary phone", phone2: "Alternate phone", hfon: "Home phone", cell: "Cell phone", pphone: "Other phone",
  olang: "Other languages", note1: "Original note 1", note2: "Original note 2", homegroup: "Home group",
  sobriety: "Sobriety date", added: "Date added", updated: "Legacy form timestamp",
  coordname: "Facility coordinator", coordfon: "Coordinator phone", coordemail: "Coordinator email",
  recdate: "Legacy form date", discharge: "Discharge date", facility: "Facility",
  reject1: "Unavailable 1", date1: "Availability date 1", reject2: "Unavailable 2", date2: "Availability date 2", reject3: "Unavailable 3", date3: "Availability date 3",
}

function LegacyDetails({ data }: { data: TreatmentLegacyData }) {
  return <details className="rounded-lg border border-border p-4"><summary className="cursor-pointer text-sm font-medium">Original record · #{data.sourceId}</summary>
    {data.fields ? <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">{Object.entries(data.fields).map(([key, value]) => <div key={key}><dt className="text-muted-foreground">{legacyLabels[key] ?? key}</dt><dd className="mt-1 break-words whitespace-pre-wrap">{typeof value === "boolean" ? (value ? "Yes" : "No") : value || "Not recorded"}</dd></div>)}</dl>
      : <><p className="mt-3 text-sm text-amber-700 dark:text-amber-300">The old site could not open this record. Only its list summary was recovered. It remains inactive and cannot be matched.</p><p className="mt-3 whitespace-pre-wrap text-sm">{data.listSummary?.filter(Boolean).join("\n")}</p></>}
  </details>
}

function ageLabel(age: number | null) { return age == null ? "Age not recorded" : `Age ${age}` }

export function TreatmentAdminClient({ contacts, recipients, matches, facilities, legacyReportRows, canEdit, canMatch, canDelete, canExport }: Props) {
  const router = useRouter()
  const [tab, setTab] = useState<Kind>("recipients")
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState("all")
  const [page, setPage] = useState(1)
  const [matchQuery, setMatchQuery] = useState("")
  const [editor, setEditor] = useState<{ kind: Kind; record: TreatmentContact | TreatmentRecipient | null; readOnly?: boolean } | null>(null)
  const [matching, setMatching] = useState<TreatmentRecipient | null>(null)
  const [removing, setRemoving] = useState<{ kind: Kind; record: TreatmentContact | TreatmentRecipient } | null>(null)
  const [pending, startTransition] = useTransition()
  const [formError, setFormError] = useState<string | null>(null)
  const contactById = useMemo(() => new Map(contacts.map((contact) => [contact.id, contact])), [contacts])
  const matchByRecipient = useMemo(() => new Map(matches.map((match) => [match.recipientId, match])), [matches])
  const records = tab === "contacts" ? contacts : recipients
  const filtered = records.filter((record) => {
    const text = Object.entries(record).filter(([key]) => !["submissionKey", "emailNormalized"].includes(key)).map(([, value]) => typeof value === "object" ? JSON.stringify(value) : value).join(" ").toLowerCase()
    const matchesQuery = query.trim().toLowerCase().split(/\s+/).every((term) => text.includes(term))
    const matchesFilter = filter === "all" || ("active" in record ? (filter === "active" ? record.active : !record.active) : record.status === filter)
    return matchesQuery && matchesFilter
  })
  const pageCount = Math.max(1, Math.ceil(filtered.length / 50))
  const currentPage = Math.min(page, pageCount)
  const visibleRecords = filtered.slice((currentPage - 1) * 50, currentPage * 50)
  const candidates = matching ? rankTreatmentContacts(matching, contacts).filter(({ contact }) => [contact.firstName, contact.lastName, contact.city, contact.zipCode].join(" ").toLowerCase().includes(matchQuery.trim().toLowerCase())) : []
  const completedHistory = legacyReportRows.filter((row) => row.status === "completed")
  const incompleteCount = contacts.filter((contact) => contact.sourceIncomplete).length
  const metrics = [
    { label: "Active volunteers", value: contacts.filter((contact) => contact.active).length },
    { label: "Awaiting a contact", value: recipients.filter((recipient) => recipient.status === "unmatched").length },
    { label: "Matched · in progress", value: recipients.filter((recipient) => recipient.status === "pending").length },
    { label: "Completed", value: recipients.filter((recipient) => recipient.status === "completed").length + completedHistory.length },
  ]

  function run(action: (data: FormData) => Promise<void>, data: FormData, close?: () => void) {
    setFormError(null)
    startTransition(async () => {
      try {
        await action(data)
        close?.()
        router.refresh()
        toast.success("Treatment records updated.")
      } catch (error) {
        const message = error instanceof Error && error.message === "Unauthorized"
          ? "Your account does not have permission for this action."
        : "Unable to save. Check the fields, including dates and ZIP code, and try again."
        setFormError(message)
        toast.error(message)
      }
    })
  }

  function changeStatus(recipientId: string, status: "unmatched" | "completed") {
    const data = new FormData()
    data.set("recipientId", recipientId)
    data.set("status", status)
    run(setTreatmentRecipientStatus, data)
  }

  function exportRecords() {
    const fields = tab === "contacts" ? contactFields : recipientFields
    startTransition(async () => {
      try {
        await downloadSpreadsheet({
          sheetName: tab === "contacts" ? "Treatment Volunteers" : "Treatment Newcomers",
          fileName: `treatment-${tab}-${new Date().toISOString().slice(0, 10)}.xlsx`,
          rows: filtered.map((record) => {
            const match = matchByRecipient.get(record.id)
            const contact = match ? contactById.get(match.contactId) : null
            return {
              ...Object.fromEntries(fields.map((field) => [field.label, valueFor(record, field.key)])),
              Status: "active" in record ? (record.active ? "Active" : "Inactive") : record.status,
              Notes: record.notes ?? "",
              "Legacy source ID": record.legacySourceId ?? "",
              "Original fields": record.legacyData?.fields ? JSON.stringify(record.legacyData.fields) : "",
              "Source details": "sourceIncomplete" in record && record.sourceIncomplete ? "Unavailable; summary only" : "Complete",
              "Matched volunteer": contact ? `${contact.firstName} ${contact.lastName}` : "",
              "Created at": record.createdAt,
            }
          }),
        })
      } catch { toast.error("Unable to export. Please try again.") }
    })
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="mb-2 flex items-center gap-2 text-sm font-medium text-primary"><Stethoscope className="h-4 w-4" aria-hidden="true" />Temporary Contact Program</div>
          <h1 className="text-2xl font-bold tracking-tight">Treatment Management</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Connect newcomers leaving treatment with A.A. volunteers in their community.</p>
        </div>
        <Badge variant={canEdit || canMatch || canDelete ? "default" : "secondary"}>{canEdit ? "Edit access" : canMatch || canDelete ? "Manage access" : "View only"}</Badge>
      </div>
      {incompleteCount > 0 && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">{incompleteCount} imported volunteer {incompleteCount === 1 ? "has" : "have"} unavailable source details. {incompleteCount === 1 ? "This record is" : "These records are"} kept inactive and excluded from matching.</p>}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {metrics.map((metric) => <div key={metric.label} className="rounded-xl border border-border bg-card p-5"><p className="text-sm text-muted-foreground">{metric.label}</p><p className="mt-2 text-3xl font-semibold tabular-nums">{metric.value}</p></div>)}
      </div>
      <Tabs value={tab} onValueChange={(value) => { setTab(value as Kind); setFilter("all"); setQuery(""); setPage(1) }}>
        <TabsList><TabsTrigger value="recipients">Newcomers ({recipients.length})</TabsTrigger><TabsTrigger value="contacts">Volunteers ({contacts.length})</TabsTrigger></TabsList>
        {(["recipients", "contacts"] as const).map((kind) => (
          <TabsContent key={kind} value={kind} className="mt-5 space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative min-w-48 flex-1"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" aria-hidden="true" /><Input type="search" aria-label={`Search ${kind === "contacts" ? "volunteers" : "newcomers"}`} placeholder="Search name, location, phone, or notes…" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1) }} className="pl-9" /></div>
              <select aria-label="Filter by status" value={filter} onChange={(event) => { setFilter(event.target.value); setPage(1) }} className="h-10 rounded-md border border-input bg-background px-3 text-sm">
                <option value="all">All statuses</option>
                {(kind === "contacts" ? ["active", "inactive"] : ["unmatched", "pending", "completed"]).map((status) => <option key={status} value={status}>{status === "pending" ? "In progress" : status[0].toUpperCase() + status.slice(1)}</option>)}
              </select>
              {canExport && <Button variant="outline" disabled={pending || !filtered.length} onClick={exportRecords}><Download className="mr-2 h-4 w-4" aria-hidden="true" />Export</Button>}
              {canEdit && <Button onClick={() => { setFormError(null); setEditor({ kind, record: null }) }}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add {kind === "contacts" ? "volunteer" : "newcomer"}</Button>}
            </div>
            <p className="text-sm text-muted-foreground" role="status">{filtered.length} {kind === "contacts" ? "volunteers" : "newcomers"}{query || filter !== "all" ? " match your filters" : " total"}</p>
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              {filtered.length === 0 ? <div className="px-6 py-16 text-center"><UsersRound className="mx-auto h-10 w-10 text-muted-foreground" aria-hidden="true" /><h2 className="mt-4 font-semibold">{query || filter !== "all" ? "No matching records" : `No ${kind === "contacts" ? "volunteers" : "newcomers"} yet`}</h2><p className="mt-2 text-sm text-muted-foreground">{query || filter !== "all" ? "Try a different search or status." : "Website submissions will appear here automatically."}</p></div> : <ul className="divide-y divide-border">{visibleRecords.map((record) => {
                const match = matchByRecipient.get(record.id)
                const contact = match ? contactById.get(match.contactId) : null
                return <li key={record.id} className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <button className="text-left font-semibold text-primary hover:underline" onClick={() => { setFormError(null); setEditor({ kind, record, readOnly: true }) }}>{record.firstName} {record.lastName}</button>
                    <p className="text-sm text-muted-foreground">{[record.city, record.zipCode, record.gender, ageLabel(record.age)].filter(Boolean).join(" · ")}</p>
                    <p className="break-words text-sm">{record.phone && <a className="hover:underline" href={`tel:${record.phone}`}>{record.phone}</a>}{"email" in record && record.email && <>{record.phone ? " · " : ""}<a className="text-primary hover:underline" href={`mailto:${record.email}`}>{record.email}</a></>}</p>
                    {"sourceIncomplete" in record && record.sourceIncomplete && <p className="text-sm text-amber-700 dark:text-amber-300">Source #{record.legacySourceId} · Summary only</p>}
                    {"treatmentFacility" in record && <p className="text-sm text-muted-foreground">{record.treatmentFacility} · Discharge: {record.dischargeDate}</p>}
                    {contact && <p className="text-sm text-primary">Contact: {contact.firstName} {contact.lastName} · {contact.phone}</p>}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2 sm:max-w-xs sm:justify-end">
                    <Badge variant={"active" in record ? (record.active ? "default" : "secondary") : (record.status === "unmatched" ? "outline" : "secondary")}>{"active" in record ? (record.active ? "Active" : "Inactive") : (record.status === "pending" ? "In progress" : record.status)}</Badge>
                    {canEdit && <Button size="sm" variant="outline" onClick={() => { setFormError(null); setEditor({ kind, record }) }}>Edit<span className="sr-only"> {record.firstName} {record.lastName}</span></Button>}
                    {"status" in record && canMatch && <>
                      <Button size="sm" variant="outline" onClick={() => { setFormError(null); setMatchQuery(""); setMatching(record) }}>{contact ? "Change match" : "Match"}<span className="sr-only"> {record.firstName} {record.lastName}</span></Button>
                      {record.status !== "completed" && <Button size="sm" variant="ghost" disabled={pending} onClick={() => changeStatus(record.id, "completed")}>Complete<span className="sr-only"> {record.firstName} {record.lastName}</span></Button>}
                      {record.status !== "unmatched" && <Button size="sm" variant="ghost" disabled={pending} onClick={() => changeStatus(record.id, "unmatched")}>Unmatch<span className="sr-only"> {record.firstName} {record.lastName}</span></Button>}
                    </>}
                    {canDelete && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setRemoving({ kind, record })}>Delete<span className="sr-only"> {record.firstName} {record.lastName}</span></Button>}
                  </div>
                </li>
              })}</ul>}
            </div>
            {pageCount > 1 && <nav aria-label="Treatment record pages" className="flex items-center justify-between gap-3"><Button variant="outline" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Previous</Button><span className="text-sm text-muted-foreground">Page {currentPage} of {pageCount}</span><Button variant="outline" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)}>Next</Button></nav>}
          </TabsContent>
        ))}
      </Tabs>
      {(facilities.length > 0 || completedHistory.length > 0) && <section className="space-y-4" aria-label="Imported facilities and history">
        <h2 className="text-lg font-semibold">Facilities and previous requests</h2>
        <details className="rounded-xl border border-border bg-card p-5"><summary className="cursor-pointer font-medium">Treatment facilities ({facilities.length})</summary><p className="mt-3 text-sm text-muted-foreground">Addresses recovered from the old database. Its facility edit pages did not expose contact names, phone numbers, or email addresses.</p><ul className="mt-4 grid gap-4 sm:grid-cols-2">{facilities.map((facility) => <li key={facility.id} className="rounded-lg border border-border p-4"><h3 className="font-medium">{facility.name}</h3><p className="mt-1 text-sm text-muted-foreground">{[facility.address, facility.city, facility.state, facility.zipCode].filter(Boolean).join(", ")}</p><p className="mt-1 text-xs text-muted-foreground">Code: {facility.code || "Not recorded"} · Source #{facility.legacySourceId}</p></li>)}</ul></details>
        <details className="rounded-xl border border-border bg-card p-5"><summary className="cursor-pointer font-medium">Completed legacy report ({completedHistory.length} rows)</summary><p className="mt-3 text-sm text-muted-foreground">Original report values are preserved, including repeated rows and historical birth/date values.</p><div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Completed requests from the legacy Treatment report</caption><thead><tr>{completedHistory[0]?.columns.map((column, index) => <th key={index} scope="col" className="whitespace-pre-line border-b p-3">{column}</th>)}</tr></thead><tbody>{completedHistory.map((row) => <tr key={row.id}>{row.cells.map((cell, index) => <td key={index} className="whitespace-pre-line border-b p-3 align-top">{cell}</td>)}</tr>)}</tbody></table></div></details>
      </section>}
      <Dialog open={!!editor} onOpenChange={(open) => { if (!open) setEditor(null) }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>{editor?.readOnly ? "View" : editor?.record ? "Edit" : "Add"} {editor?.kind === "contacts" ? "volunteer" : "newcomer"}</DialogTitle><DialogDescription>{editor?.readOnly ? "Treatment TCP record and contact details." : "Keep contact information current for the Treatment TCP Coordinator."}</DialogDescription></DialogHeader>
          {editor && <form key={`${editor.kind}-${editor.record?.id ?? "new"}-${editor.readOnly}`} action={(data) => run(editor.kind === "contacts" ? saveTreatmentContact : saveTreatmentRecipient, data, () => setEditor(null))} className="space-y-5">
            {editor.record && <input type="hidden" name="id" value={editor.record.id} />}
            <fieldset disabled={pending || editor.readOnly} className="grid gap-4 sm:grid-cols-2">
              {(editor.kind === "contacts" ? contactFields : recipientFields).map((field) => <div key={field.key} className="space-y-2"><Label htmlFor={`treatment-${field.key}`}>{field.label}</Label><Input id={`treatment-${field.key}`} name={field.key} type={editor.record?.legacySourceId && field.key === "email" ? "text" : field.type ?? "text"} required={!editor.record?.legacySourceId || field.key === "firstName"} defaultValue={valueFor(editor.record, field.key)} maxLength={field.maxLength} min={field.type === "number" ? 1 : undefined} max={field.type === "number" ? 120 : undefined} pattern={field.key === "zipCode" ? "[0-9]{5}(-[0-9]{4})?" : undefined} /></div>)}
              {editor.kind === "contacts" && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" disabled={!!editor.record && "sourceIncomplete" in editor.record && editor.record.sourceIncomplete} defaultChecked={!editor.record || ("active" in editor.record && editor.record.active)} />Active volunteer</label>}
              <div className="space-y-2 sm:col-span-2"><Label htmlFor="treatment-notes">Coordinator notes</Label><Textarea id="treatment-notes" name="notes" maxLength={4000} defaultValue={editor.record?.notes ?? ""} /></div>
            </fieldset>
            {editor.record?.legacyData && <LegacyDetails data={editor.record.legacyData} />}
            {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
            <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setEditor(null)}>{editor.readOnly ? "Close" : "Cancel"}</Button>{!editor.readOnly && <Button type="submit" disabled={pending}>{pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}Save</Button>}</div>
          </form>}
        </DialogContent>
      </Dialog>
      <Dialog open={!!matching} onOpenChange={(open) => { if (!open) setMatching(null) }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>Match {matching?.firstName} {matching?.lastName}</DialogTitle><DialogDescription>Active volunteers ranked by ZIP, city, gender, and age. Review the details and choose a contact.</DialogDescription></DialogHeader>
          <p className="text-sm text-muted-foreground">{matching?.city} · {matching?.zipCode} · {matching?.gender} · {ageLabel(matching?.age ?? null)}</p>
          <Input type="search" aria-label="Search matching volunteers" placeholder="Search volunteers by name, city, or ZIP…" value={matchQuery} onChange={(event) => setMatchQuery(event.target.value)} />
          <p className="text-xs text-muted-foreground">Showing {Math.min(candidates.length, 50)} of {candidates.length} volunteers. Missing ages or locations do not improve a match score.</p>
          {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
          {candidates.length === 0 && <p className="py-8 text-center text-muted-foreground">Add an active volunteer to make a match.</p>}
          <ul className="divide-y divide-border">{candidates.slice(0, 50).map(({ contact, reasons }) => <li key={contact.id} className="flex items-center justify-between gap-4 py-4"><div><p className="font-medium">{contact.firstName} {contact.lastName}</p><p className="text-sm text-muted-foreground">{contact.city} · {contact.zipCode} · {contact.gender} · {ageLabel(contact.age)}</p><p className="text-sm">{contact.phone}</p><p className="mt-1 text-xs text-primary">{reasons.join(" · ") || "No shared matching criteria"}</p></div><Button size="sm" disabled={pending} onClick={() => { const data = new FormData(); data.set("recipientId", matching!.id); data.set("contactId", contact.id); run(matchTreatmentRecipient, data, () => setMatching(null)) }}>Select<span className="sr-only"> {contact.firstName} {contact.lastName}</span></Button></li>)}</ul>
        </DialogContent>
      </Dialog>
      <AlertDialog open={!!removing} onOpenChange={(open) => { if (!open) setRemoving(null) }}>
        <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete {removing?.record.firstName} {removing?.record.lastName}?</AlertDialogTitle><AlertDialogDescription>This permanently removes this treatment record and its match history.{removing?.kind === "contacts" && " Newcomers currently assigned to this volunteer will return to unmatched."}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel><Button variant="destructive" disabled={pending} onClick={() => { if (!removing) return; const data = new FormData(); data.set("id", removing.record.id); run(removing.kind === "contacts" ? deleteTreatmentContact : deleteTreatmentRecipient, data, () => setRemoving(null)) }}>Delete record</Button></AlertDialogFooter></AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
