"use client"

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react"
import { AlertTriangle, CheckCircle2, MoreHorizontal, RefreshCw, Search, ShieldCheck, UserRoundX } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { districtOptions } from "@/lib/constants/districts"
import { SERVICE_POSITION_OPTIONS } from "@/lib/quorum/constants"
import type { QuorumDashboardAttendance, QuorumEventStatus, QuorumRosterRow } from "@/lib/quorum/types"

type CorrectionAction = "exclude" | "restore" | "make_voting" | "make_non_voting" | "clear_override"

const positionLabels = new Map(SERVICE_POSITION_OPTIONS.map((item) => [item.value, item.label]))
const districtLabels = new Map(districtOptions.map(({ value, label }) => [value, label]))
districtLabels.set("other", "Other")
districtLabels.set("dont_know", "Don’t know")

function districtLabel(district = "") {
  return districtLabels.get(district) ?? (district || "Unspecified")
}

export function QuorumAdminPanel({ eventKey, eventStatus }: { eventKey: string; eventStatus: QuorumEventStatus }) {
  const [attendance, setAttendance] = useState<QuorumDashboardAttendance | null>(null)
  const [query, setQuery] = useState("")
  const [groupByPosition, setGroupByPosition] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [accessDenied, setAccessDenied] = useState(false)
  const [correction, setCorrection] = useState<{ row: QuorumRosterRow; action: CorrectionAction } | null>(null)
  const activeRequest = useRef<AbortController | null>(null)
  const rows = attendance?.rows
  const canEdit = eventStatus === "open" && attendance?.canEdit === true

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
    return (rows ?? []).filter((row) =>
      [row.displayName, positionLabels.get(row.servicePosition) ?? row.servicePosition, row.positionDetail, districtLabel(row.district)]
        .some((value) => value.toLowerCase().includes(needle)),
    )
  }, [query, rows])

  const groups = useMemo(() => {
    if (!groupByPosition) return [{ id: "all", label: "", rows: filtered }]

    const byPosition = new Map<QuorumRosterRow["servicePosition"], QuorumRosterRow[]>()
    for (const row of filtered) {
      const group = byPosition.get(row.servicePosition)
      if (group) group.push(row)
      else byPosition.set(row.servicePosition, [row])
    }

    return SERVICE_POSITION_OPTIONS.flatMap(({ value, label }) => {
      const matches = byPosition.get(value)
      return matches ? [{ id: value, label, rows: matches }] : []
    })
  }, [filtered, groupByPosition])

  return (
    <section id="quorum-roster" aria-labelledby="quorum-roster-heading" className="mx-auto mt-8 max-w-7xl scroll-mt-24 px-4 sm:px-6 lg:px-8">
      <div className="overflow-hidden rounded-2xl border border-amber-300/40 bg-card shadow-lg shadow-amber-500/5">
        <div className="border-b bg-amber-50/70 p-5 dark:bg-amber-950/15 sm:p-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3">
              <ShieldCheck className="h-6 w-6 shrink-0 text-amber-700 dark:text-amber-400" />
              <h2 id="quorum-roster-heading" className="text-xl font-semibold">Admin attendee list</h2>
            </div>
            {!accessDenied && <Button variant="outline" size="sm" className="self-start" onClick={() => void load(true)}><RefreshCw className="h-4 w-4" />Refresh attendance</Button>}
          </div>
        </div>

        {accessDenied && <p role="status" className="p-5 text-sm text-muted-foreground">Sign in with an Area admin account to view attendance.</p>}
        {!accessDenied && loadError && <p role="status" className="px-5 py-4 text-sm text-destructive">Could not refresh attendance. Try refreshing again.</p>}
        {!accessDenied && !loadError && !attendance && <p role="status" className="p-5 text-sm text-muted-foreground">Loading attendance…</p>}
        {rows && (
          <>
            <div className="flex flex-wrap items-center gap-3 border-b px-5 py-4 sm:px-6">
              <div className="relative w-full max-w-md sm:w-auto sm:flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input aria-label="Search attendees" className="pl-9" placeholder="Search name, position, or district" value={query} onChange={(event) => setQuery(event.target.value)} />
              </div>
              <Button
                type="button"
                variant={groupByPosition ? "secondary" : "outline"}
                aria-pressed={groupByPosition}
                aria-controls="quorum-roster-table"
                onClick={() => setGroupByPosition((enabled) => !enabled)}
              >
                Group by position
              </Button>
            </div>
            <div className="overflow-x-auto">
              <table id="quorum-roster-table" aria-labelledby="quorum-roster-heading" className="w-full text-left text-sm">
                <thead className="border-b bg-muted/30 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-3 sm:px-5">Attendee</th>
                    <th scope="col" className="px-2 py-3 sm:px-4">Entered position</th>
                    <th scope="col" className="px-2 py-3 sm:px-4">District</th>
                    <th scope="col" className="px-2 py-3 sm:px-4">Voting status</th>
                    {canEdit && <th scope="col" className="w-12 py-3 pr-2 sm:px-3"><span className="sr-only">Actions</span></th>}
                  </tr>
                </thead>
                {groups.map((group) => (
                  <tbody key={group.id} className="divide-y border-b last:border-b-0">
                    {groupByPosition && (
                      <tr>
                        <th scope="rowgroup" colSpan={canEdit ? 5 : 4} className="bg-muted/60 px-3 py-2.5 text-left font-semibold sm:px-5">
                          {group.label}
                        </th>
                      </tr>
                    )}
                    {group.rows.map((row) => (
                      <tr key={row.submissionId} className={row.counted ? "align-top" : "align-top bg-muted/30 opacity-65"}>
                        <th scope="row" className="px-3 py-4 text-left font-medium wrap-anywhere sm:px-5">
                          {row.displayName}
                          {canEdit && row.submittedAt && <p className="mt-1 text-xs font-normal text-muted-foreground">{new Date(row.submittedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</p>}
                        </th>
                        <td className="px-2 py-4 wrap-anywhere sm:px-4">
                          <p>{positionLabels.get(row.servicePosition) ?? row.servicePosition}{row.isAlternate && row.servicePosition !== "alt_gsr" && row.servicePosition !== "alt_dcm" ? " · Alternate" : ""}</p>
                          {row.positionDetail && <p className="mt-1 text-xs text-muted-foreground">{row.positionDetail}</p>}
                        </td>
                        <td className="px-2 py-4 sm:px-4">{districtLabel(row.district)}</td>
                        <td className="px-2 py-4 sm:px-4"><div className="flex flex-wrap gap-2"><Badge variant={row.effectiveClassification === "voting" && row.counted ? "default" : "secondary"}>{row.counted ? (row.effectiveClassification === "voting" ? "Voting" : "Non-voting") : "Excluded"}</Badge>{row.hasVotingOverride && <Badge variant="outline">Override</Badge>}</div>{row.conflict && <p className="mt-2 flex max-w-xs gap-1.5 text-xs text-amber-700 dark:text-amber-400"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{row.conflict}</p>}</td>
                        {canEdit && <td className="py-4 pr-2 sm:px-3"><DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon"><MoreHorizontal className="h-4 w-4" /><span className="sr-only">Correct {row.displayName}</span></Button></DropdownMenuTrigger><DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setCorrection({ row, action: row.counted ? "exclude" : "restore" })}>{row.counted ? <><UserRoundX className="mr-2 h-4 w-4" />Exclude duplicate</> : <><CheckCircle2 className="mr-2 h-4 w-4" />Restore submission</>}</DropdownMenuItem>
                          {row.hasVotingSeat && <><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => setCorrection({ row, action: "make_voting" })}>Make voting representative</DropdownMenuItem><DropdownMenuItem onSelect={() => setCorrection({ row, action: "make_non_voting" })}>Mark non-voting</DropdownMenuItem>{row.hasVotingOverride && <DropdownMenuItem onSelect={() => setCorrection({ row, action: "clear_override" })}>Clear voting override</DropdownMenuItem>}</>}
                        </DropdownMenuContent></DropdownMenu></td>}
                      </tr>
                    ))}
                  </tbody>
                ))}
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

function CorrectionDialog({ eventKey, correction, onClose, onSaved }: { eventKey: string; correction: { row: QuorumRosterRow; action: CorrectionAction } | null; onClose: () => void; onSaved: () => Promise<void> }) {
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

  return <Dialog open={!!correction} onOpenChange={(open) => { if (!open) { setReason(""); setError(null); onClose() } }}><DialogContent><DialogHeader><DialogTitle>{correction ? labels[correction.action] : "Correct attendance"}</DialogTitle><DialogDescription>{correction ? `This change affects ${correction.row.displayName} and will be recorded in the event spreadsheet.` : ""}</DialogDescription></DialogHeader><div className="space-y-2"><Label htmlFor="correction-reason">Reason</Label><Textarea id="correction-reason" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Duplicate entry, primary present, role correction…" />{error && <p className="text-sm text-destructive">{error}</p>}</div><DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={isPending || reason.trim().length < 3}>{isPending ? "Saving…" : "Save correction"}</Button></DialogFooter></DialogContent></Dialog>
}
