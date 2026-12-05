"use client"

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react"
import Link from "next/link"
import { AlertTriangle, CheckCircle2, MoreHorizontal, RefreshCw, Search, ShieldCheck, UserRoundX } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { NEWSLETTER_DELIVERY_OPTIONS, SERVICE_POSITION_OPTIONS } from "@/lib/quorum/constants"
import type {
  ClassifiedQuorumRow,
  QuorumAdminRow,
  QuorumAttendanceBreakdown,
  QuorumAttendanceCounts,
  QuorumDashboardAttendance,
  QuorumEventStatus,
} from "@/lib/quorum/types"

type AdminRow = ClassifiedQuorumRow<QuorumAdminRow>
type CorrectionAction = "exclude" | "restore" | "make_voting" | "make_non_voting" | "clear_override"

const positionLabels = new Map(SERVICE_POSITION_OPTIONS.map((item) => [item.value, item.label]))
const newsletterDeliveryLabels = new Map(NEWSLETTER_DELIVERY_OPTIONS.map((item) => [item.value, item.label]))
const zeroCounts = { voting: 0, nonVoting: 0, total: 0 }

export function QuorumAdminPanel({ eventKey, eventStatus }: { eventKey: string; eventStatus: QuorumEventStatus }) {
  const [attendance, setAttendance] = useState<QuorumDashboardAttendance | null>(null)
  const [query, setQuery] = useState("")
  const [loadError, setLoadError] = useState(false)
  const [accessDenied, setAccessDenied] = useState(false)
  const [correction, setCorrection] = useState<{ row: AdminRow; action: CorrectionAction } | null>(null)
  const activeRequest = useRef<AbortController | null>(null)
  const closed = eventStatus === "closed" || attendance?.closed === true
  const rows = !closed && attendance?.closed === false ? attendance.rows : null
  const canEdit = attendance?.closed === false && attendance.canEdit

  const load = useCallback(async (replace = false) => {
    if (activeRequest.current && !replace) return
    activeRequest.current?.abort()
    const controller = new AbortController()
    activeRequest.current = controller
    try {
      const response = await fetch(`/api/quorum/${eventKey}/admin/attendees`, { cache: "no-store", signal: controller.signal })
      if (controller.signal.aborted) return
      if (response.status === 401 || response.status === 403) {
        setAttendance(null)
        setCorrection(null)
        setAccessDenied(true)
        return
      }
      if (!response.ok) throw new Error("Attendance unavailable")
      const data = (await response.json()) as QuorumDashboardAttendance
      if (controller.signal.aborted) return
      setAttendance(data)
      setLoadError(false)
      if (data.closed) setCorrection(null)
    } catch {
      if (!controller.signal.aborted) setLoadError(true)
    } finally {
      if (activeRequest.current === controller) activeRequest.current = null
    }
  }, [eventKey])

  useEffect(() => {
    if (accessDenied) return
    const refreshWhenVisible = () => { if (!document.hidden) void load() }
    const initialLoad = window.setTimeout(() => void load(), 0)
    const interval = window.setInterval(refreshWhenVisible, 10_000)
    document.addEventListener("visibilitychange", refreshWhenVisible)
    return () => {
      window.clearTimeout(initialLoad)
      window.clearInterval(interval)
      document.removeEventListener("visibilitychange", refreshWhenVisible)
      activeRequest.current?.abort()
      activeRequest.current = null
    }
  }, [accessDenied, load])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return rows ?? []
    return (rows ?? []).filter((row) => [row.name, row.district, row.homeGroup, row.email, row.servicePosition].some((value) => value.toLowerCase().includes(needle)))
  }, [query, rows])

  return (
    <section id="quorum-attendance" aria-labelledby="quorum-attendance-heading" className="mx-auto mt-12 max-w-7xl scroll-mt-24 px-4 sm:px-6 lg:px-8">
      <div className="overflow-hidden rounded-2xl border border-amber-300/40 bg-card shadow-lg shadow-amber-500/5">
        <div className="border-b bg-amber-50/70 p-5 dark:bg-amber-950/15 sm:p-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3">
              <ShieldCheck className="h-6 w-6 shrink-0 text-amber-700 dark:text-amber-400" />
              <h2 id="quorum-attendance-heading" className="text-xl font-semibold">Admin attendance</h2>
            </div>
            {!accessDenied && <Button variant="outline" size="sm" className="self-start" onClick={() => void load(true)}><RefreshCw className="h-4 w-4" />Refresh attendance</Button>}
          </div>
        </div>

        {accessDenied && <p role="status" className="p-5 text-sm text-muted-foreground">Sign in with an Area admin account to view attendance.</p>}
        {!accessDenied && loadError && <p role="status" className="px-5 py-4 text-sm text-destructive">Could not refresh attendance. Try refreshing again.</p>}
        {!accessDenied && !loadError && !attendance && <p role="status" className="p-5 text-sm text-muted-foreground">Loading attendance…</p>}
        {attendance && <AttendanceBreakdown breakdown={attendance.breakdown} closed={closed} />}

        {closed && attendance && (
          <p className="border-t px-5 py-4 text-sm text-muted-foreground sm:px-6">
            The attendee list is archived in the private spreadsheet. <Link href="/admin/quorum" className="font-medium text-primary underline underline-offset-4">Find the event in Quorum admin</Link>.
          </p>
        )}
        {rows && (
          <>
            <div className="border-y p-5 sm:p-6">
              <h3 id="quorum-roster-heading" className="text-lg font-semibold">Attendee list</h3>
              {canEdit && <p className="mt-1 text-sm text-muted-foreground">Corrections are saved to the event spreadsheet.</p>}
              <div className="relative mt-4 max-w-md"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label="Search attendees" className="pl-9" placeholder="Search name, district, group, or email" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
            </div>
            <div className="overflow-x-auto">
              <table aria-labelledby="quorum-roster-heading" className="w-full min-w-[1100px] text-left text-sm">
                <thead className="border-b bg-muted/30 text-xs uppercase tracking-wide text-muted-foreground"><tr><th className="px-5 py-3">Attendee</th><th className="px-4 py-3">Representation</th><th className="px-4 py-3">Voting status</th><th className="px-4 py-3">Contact</th><th className="px-4 py-3">Address</th><th className="w-12 px-3 py-3"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody className="divide-y">
                  {filtered.map((row) => (
                    <tr key={row.submissionId} className={row.counted ? "align-top" : "align-top bg-muted/30 opacity-65"}>
                      <td className="px-5 py-4"><p className="font-medium">{row.name}</p><p className="mt-1 text-xs text-muted-foreground">{new Date(row.submittedAt).toLocaleString()}</p>{row.correctionReason && <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">Last correction: {row.correctionReason}</p>}</td>
                      <td className="px-4 py-4"><p>{positionLabels.get(row.servicePosition) ?? row.servicePosition}{row.isAlternate ? " · Alternate" : ""}</p><p className="mt-1 text-xs text-muted-foreground">District {row.district} · {row.homeGroup}</p>{row.positionDetail && <p className="mt-1 text-xs text-muted-foreground">{row.positionDetail}</p>}</td>
                      <td className="px-4 py-4"><div className="flex flex-wrap gap-2"><Badge variant={row.effectiveClassification === "voting" && row.counted ? "default" : "secondary"}>{row.counted ? (row.effectiveClassification === "voting" ? "Voting" : "Non-voting") : "Excluded"}</Badge>{row.adminVotingOverride && <Badge variant="outline">Override</Badge>}</div>{row.conflict && <p className="mt-2 flex max-w-xs gap-1.5 text-xs text-amber-700 dark:text-amber-400"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{row.conflict}</p>}</td>
                      <td className="px-4 py-4"><a className="text-primary hover:underline" href={`mailto:${row.email}`}>{row.email}</a><p className="mt-1">{row.phone}</p><p className="mt-2 text-xs text-muted-foreground">The Pigeon: {newsletterDeliveryLabels.get(row.newsletterDelivery) ?? "Neither"}</p></td>
                      <td className="px-4 py-4 text-muted-foreground"><p>{row.streetAddress}</p><p>{row.city}, {row.state} {row.zip}</p></td>
                      <td className="px-3 py-4">{canEdit && <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /><span className="sr-only">Correct {row.name}</span></Button></DropdownMenuTrigger><DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => setCorrection({ row, action: row.counted ? "exclude" : "restore" })}>{row.counted ? <><UserRoundX className="mr-2 h-4 w-4" />Exclude duplicate</> : <><CheckCircle2 className="mr-2 h-4 w-4" />Restore submission</>}</DropdownMenuItem>
                        {row.seatKey && <><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => setCorrection({ row, action: "make_voting" })}>Make voting representative</DropdownMenuItem><DropdownMenuItem onSelect={() => setCorrection({ row, action: "make_non_voting" })}>Mark non-voting</DropdownMenuItem>{row.adminVotingOverride && <DropdownMenuItem onSelect={() => setCorrection({ row, action: "clear_override" })}>Clear voting override</DropdownMenuItem>}</>}
                      </DropdownMenuContent></DropdownMenu>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {filtered.length === 0 && <div className="p-10 text-center text-sm text-muted-foreground">{rows.length ? "No attendees match this search." : "No attendees have checked in yet."}</div>}
            </div>
          </>
        )}
      </div>
      {rows && canEdit && <CorrectionDialog eventKey={eventKey} correction={correction} onClose={() => setCorrection(null)} onSaved={async () => { setCorrection(null); await load(true); window.dispatchEvent(new Event("quorum-updated")) }} />}
    </section>
  )
}

function AttendanceBreakdown({ breakdown, closed }: { breakdown: QuorumAttendanceBreakdown; closed: boolean }) {
  return (
    <div className="p-5 sm:p-6">
      <h3 id="quorum-breakdown-heading" className="text-lg font-semibold">{closed ? "Final attendance by service position" : "Attendance by service position"}</h3>
      <p className="mt-1 text-sm text-muted-foreground">Counts reflect quorum voting rules and exclude submissions marked as duplicates.</p>
      <div className="mt-4 overflow-x-auto rounded-xl border">
        <table aria-labelledby="quorum-breakdown-heading" className="w-full text-sm">
          <thead className="border-b bg-muted/50 text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-3 text-left sm:px-4">Service position</th>
              <th scope="col" className="px-2 py-3 text-right sm:px-4">Voting</th>
              <th scope="col" className="px-2 py-3 text-right whitespace-nowrap sm:px-4">Non-voting</th>
              <th scope="col" className="px-3 py-3 text-right sm:px-4">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {SERVICE_POSITION_OPTIONS.map(({ value, label }) => (
              <Fragment key={value}>
                <tr>
                  <th scope="row" className="px-3 py-2.5 text-left font-medium sm:px-4">{label}</th>
                  <AttendanceCountCells counts={breakdown.positions[value] ?? zeroCounts} />
                </tr>
                {value === "area_officer" && breakdown.areaOffices.map(({ id, label, counts }) => (
                  <tr key={id} className="bg-muted/20 text-muted-foreground">
                    <th scope="row" className="py-2 pl-6 pr-2 text-left font-normal wrap-anywhere sm:pl-8">{label}</th>
                    <AttendanceCountCells counts={counts} />
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
          <tfoot className="border-t bg-muted/50 font-semibold">
            <tr>
              <th scope="row" className="px-3 py-3 text-left sm:px-4">Total present</th>
              <AttendanceCountCells counts={breakdown.totals} />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}

function AttendanceCountCells({ counts }: { counts: QuorumAttendanceCounts }) {
  return <>
    <td className="px-2 text-right tabular-nums sm:px-4">{counts.voting}</td>
    <td className="px-2 text-right tabular-nums sm:px-4">{counts.nonVoting}</td>
    <td className="px-3 text-right font-semibold tabular-nums sm:px-4">{counts.total}</td>
  </>
}

function CorrectionDialog({ eventKey, correction, onClose, onSaved }: { eventKey: string; correction: { row: AdminRow; action: CorrectionAction } | null; onClose: () => void; onSaved: () => Promise<void> }) {
  const [reason, setReason] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const labels: Record<CorrectionAction, string> = { exclude: "Exclude duplicate submission", restore: "Restore submission", make_voting: "Make voting representative", make_non_voting: "Mark non-voting", clear_override: "Clear voting override" }

  function save() {
    if (!correction) return
    setError(null)
    startTransition(async () => {
      const response = await fetch(`/api/quorum/${eventKey}/admin/attendees`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ submissionId: correction.row.submissionId, action: correction.action, reason }) })
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string }
        setError(data.error ?? "Correction could not be saved.")
        return
      }
      setReason("")
      await onSaved()
    })
  }

  return <Dialog open={!!correction} onOpenChange={(open) => { if (!open) { setReason(""); setError(null); onClose() } }}><DialogContent><DialogHeader><DialogTitle>{correction ? labels[correction.action] : "Correct attendance"}</DialogTitle><DialogDescription>{correction ? `This change affects ${correction.row.name} and will be recorded in the event spreadsheet.` : ""}</DialogDescription></DialogHeader><div className="space-y-2"><Label htmlFor="correction-reason">Reason</Label><Textarea id="correction-reason" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Duplicate entry, primary present, role correction…" />{error && <p className="text-sm text-destructive">{error}</p>}</div><DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={isPending || reason.trim().length < 3}>{isPending ? "Saving…" : "Save correction"}</Button></DialogFooter></DialogContent></Dialog>
}
