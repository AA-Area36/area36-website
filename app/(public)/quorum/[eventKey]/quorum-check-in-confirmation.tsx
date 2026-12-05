"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { CheckCircle2, Pencil } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { QUORUM_DISTRICT_OPTIONS, SERVICE_POSITION_OPTIONS, quorumPositionHasDetail } from "@/lib/quorum/constants"
import type { PublicQuorumEvent, QuorumCheckInSummary } from "@/lib/quorum/types"
import { quorumCheckInEditSchema, type QuorumCheckInEditInput } from "@/lib/schemas/quorum"
import { restoreQuorumCheckIn, saveQuorumCheckInEdit } from "./actions"

type Props = {
  event: PublicQuorumEvent
  initialCheckIn: QuorumCheckInSummary
  receiptKey?: string
  onNewCheckIn: () => void
}

const voteLabels = {
  voting: "Voting",
  non_voting: "Non-voting",
  excluded: "Excluded from quorum",
}
const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"

export function QuorumCheckInConfirmation({ event, initialCheckIn, receiptKey, onNewCheckIn }: Props) {
  const [checkIn, setCheckIn] = useState(initialCheckIn)
  const [editing, setEditing] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState(false)
  const [updated, setUpdated] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const district = QUORUM_DISTRICT_OPTIONS.find(({ value }) => value === checkIn.district)?.label ?? checkIn.district
  const position = SERVICE_POSITION_OPTIONS.find(({ value }) => value === checkIn.servicePosition)?.label ?? checkIn.servicePosition
  const vote = checkIn.votingStatus ? voteLabels[checkIn.votingStatus] : "Status unavailable"

  useEffect(() => {
    if (!editing) heading.current?.focus()
  }, [editing])

  async function refresh() {
    if (!receiptKey) return
    setRefreshing(true)
    setRefreshError(false)
    try {
      const result = await restoreQuorumCheckIn(event.eventKey, receiptKey)
      if (result.status === "found") setCheckIn(result.checkIn)
      else setRefreshError(true)
    } catch {
      setRefreshError(true)
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <section className="relative overflow-hidden bg-primary/5 px-4 py-12 sm:py-20">
      <Card className="mx-auto max-w-2xl border-primary/15 shadow-lg shadow-primary/5">
        <CardHeader className="border-b">
          <div className="flex items-start gap-4">
            <span className="rounded-full bg-emerald-100 p-3 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
              <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
            </span>
            <div>
              <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold tracking-tight sm:text-3xl">You’re checked in</h1>
              <p className="mt-1 text-sm text-muted-foreground">{event.title}</p>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-6 pt-6">
          {editing && receiptKey ? (
            <CheckInEditor
              eventKey={event.eventKey}
              receiptKey={receiptKey}
              checkIn={checkIn}
              onCancel={() => setEditing(false)}
              onSaved={(next) => { setCheckIn(next); setUpdated(true); setEditing(false) }}
            />
          ) : (
            <>
              {updated && <p role="status" className="text-sm font-medium text-primary">Check-in details updated.</p>}
              <dl className="grid divide-y divide-border/70 overflow-hidden rounded-lg border">
                <SummaryLine label="Name">{checkIn.name}</SummaryLine>
                <SummaryLine label="District">{district || "Unspecified"}</SummaryLine>
                <SummaryLine label="Service position">
                  {position}
                  {checkIn.positionDetail && <span className="block text-sm font-normal text-muted-foreground">{checkIn.positionDetail}{checkIn.representation === "alternate" ? " · Alternate" : ""}</span>}
                </SummaryLine>
                <SummaryLine label="Voting status">
                  <Badge variant={checkIn.votingStatus === "voting" ? "default" : "secondary"}>{vote}</Badge>
                </SummaryLine>
              </dl>
              {refreshError && <p role="status" className="text-sm text-destructive">Could not refresh your voting status. Try again in a moment.</p>}
              <div className="flex flex-wrap gap-2">
                {checkIn.canEdit && receiptKey && (
                  <Button type="button" onClick={() => { setUpdated(false); setEditing(true) }}><Pencil className="h-4 w-4" />Edit check-in</Button>
                )}
                {checkIn.votingStatus === null && receiptKey && (
                  <Button type="button" variant="outline" onClick={() => void refresh()} disabled={refreshing}>Refresh voting status</Button>
                )}
                <Button asChild variant="outline"><Link href={`/quorum/${event.eventKey}/dashboard`}>View quorum dashboard</Link></Button>
              </div>
              {event.status === "open" && (
                <div className="border-t pt-4">
                  <Button type="button" variant="ghost" onClick={onNewCheckIn}>Submit a new check-in</Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </section>
  )
}

function SummaryLine({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 px-4 py-3 sm:grid-cols-[9rem_minmax(0,1fr)] sm:items-baseline">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="font-medium wrap-anywhere">{children}</dd>
    </div>
  )
}

function CheckInEditor({ eventKey, receiptKey, checkIn, onCancel, onSaved }: {
  eventKey: string
  receiptKey: string
  checkIn: QuorumCheckInSummary
  onCancel: () => void
  onSaved: (checkIn: QuorumCheckInSummary) => void
}) {
  const [error, setError] = useState<string | null>(null)
  const form = useForm<QuorumCheckInEditInput>({
    resolver: zodResolver(quorumCheckInEditSchema),
    defaultValues: checkIn,
  })
  // eslint-disable-next-line react-hooks/incompatible-library -- React Hook Form watch drives conditional role fields.
  const position = form.watch("servicePosition")
  const { errors, isSubmitting } = form.formState

  useEffect(() => {
    form.setFocus("name")
  }, [form])

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null)
    try {
      const result = await saveQuorumCheckInEdit(eventKey, receiptKey, values)
      if (result.success) onSaved(result.checkIn)
      else setError(result.error)
    } catch {
      setError("We couldn’t confirm your changes. Try saving again.")
    }
  })

  return (
    <form className="space-y-5" onSubmit={onSubmit} noValidate aria-label="Edit check-in">
      <h2 className="text-lg font-semibold">Edit check-in</h2>
      <fieldset disabled={isSubmitting} className="space-y-5">
        <div className="space-y-2">
          <label htmlFor="receipt-name" className="text-sm font-medium">First and last name</label>
          <Input id="receipt-name" autoComplete="name" required aria-invalid={!!errors.name} {...form.register("name")} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <label htmlFor="receipt-district" className="text-sm font-medium">District</label>
            <select id="receipt-district" className={selectClass} required aria-invalid={!!errors.district} {...form.register("district")}>
              {QUORUM_DISTRICT_OPTIONS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
          <div className="space-y-2">
            <label htmlFor="receipt-position" className="text-sm font-medium">Service position</label>
            <select id="receipt-position" className={selectClass} required {...form.register("servicePosition", {
              onChange: () => {
                form.setValue("positionDetail", "")
                form.setValue("representation", "primary")
              },
            })}>
              {SERVICE_POSITION_OPTIONS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>
        </div>
        {quorumPositionHasDetail(position) && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <label htmlFor="receipt-position-detail" className="text-sm font-medium">{position === "area_officer" ? "Area office" : "Committee name"}</label>
              <Input id="receipt-position-detail" required aria-invalid={!!errors.positionDetail} {...form.register("positionDetail")} />
            </div>
            <div className="space-y-2">
              <label htmlFor="receipt-representation" className="text-sm font-medium">Representation</label>
              <select id="receipt-representation" className={selectClass} {...form.register("representation")}>
                <option value="primary">Primary</option>
                <option value="alternate">Alternate for an absent primary</option>
              </select>
            </div>
          </div>
        )}
      </fieldset>
      {(error || Object.keys(errors).length > 0) && (
        <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          {error && <p>{error}</p>}
          {Object.entries(errors).map(([field, issue]) => <p key={field}>{issue.message}</p>)}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={isSubmitting}>{isSubmitting ? "Saving…" : "Save changes"}</Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={isSubmitting}>Cancel</Button>
      </div>
    </form>
  )
}
