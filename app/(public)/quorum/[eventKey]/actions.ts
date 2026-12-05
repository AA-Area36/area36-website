"use server"

import { quorumCheckInEditSchema, quorumEventKeySchema, quorumRegistrationSchema, type QuorumCheckInEditInput, type QuorumRegistrationInput } from "@/lib/schemas/quorum"
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit"
import { verifyRecaptcha } from "@/lib/security/recaptcha"
import { QUORUM_CHECK_IN_UNCONFIRMED, QuorumCheckInError } from "@/lib/quorum/check-in-errors"
import { summarizeQuorumCheckIn } from "@/lib/quorum/attendance"
import { buildQuorumSeatKey, isQuorumAlternate } from "@/lib/quorum/classification"
import { QUORUM_RECEIPT_TTL_MS, quorumPositionHasDetail } from "@/lib/quorum/constants"
import { appendQuorumSubmission, getQuorumAdminRows, getQuorumEventByKey, updateQuorumCheckIn } from "@/lib/quorum/google"
import { getQuorumReservation } from "@/lib/quorum/idempotency"
import { isQuorumReceiptKey, quorumReceiptSubmissionId } from "@/lib/quorum/receipt"
import type { QuorumCheckInSummary } from "@/lib/quorum/types"
import { getDb } from "@/lib/db"
import { invalidateEdgeCache } from "@/lib/cache/edge-cache"
import { getRedactedErrorMetadata } from "@/lib/api/error-response"

async function refreshQuorumCounts(eventKey: string) {
  try {
    await invalidateEdgeCache(`quorum:summary:${eventKey}`)
  } catch (error) {
    // Attendance is durable already; a cache failure must not invite another check-in.
    console.error("Quorum summary refresh pending", getRedactedErrorMetadata(error))
  }
}

export async function submitQuorumRegistration(eventKey: string, data: QuorumRegistrationInput, submissionId: string, receiptKey?: string) {
  if (!/^[A-Za-z0-9_-]{18}$/.test(submissionId ?? "")) return { success: false as const, error: "Refresh the check-in form and try again." }
  const parsedEventKey = quorumEventKeySchema.safeParse(eventKey)
  if (!parsedEventKey.success) {
    return { success: false as const, error: "Check-in for this event is unavailable." }
  }
  if (receiptKey !== undefined &&
    (!isQuorumReceiptKey(receiptKey) || await quorumReceiptSubmissionId(parsedEventKey.data, receiptKey) !== submissionId)) {
    return { success: false as const, error: "Refresh the check-in form and try again." }
  }
  const parsed = quorumRegistrationSchema.safeParse(data)
  if (!parsed.success) {
    return { success: false as const, error: parsed.error.errors[0]?.message ?? "Check the form and try again." }
  }

  const ip = await getClientIp()
  const rateLimit = await checkRateLimit(`quorum-submit:${parsedEventKey.data}:${ip}`, {
    limit: 60,
    windowMs: 5 * 60 * 1000,
  })
  if (!rateLimit.ok) {
    return { success: false as const, error: "Too many check-ins were received from this network. Ask an administrator for help." }
  }

  const recaptcha = await verifyRecaptcha(parsed.data.recaptchaToken, "quorum_check_in")
  if (!recaptcha.success) return { success: false as const, error: recaptcha.error }

  try {
    const event = await getQuorumEventByKey(parsedEventKey.data)
    if (!event || event.status !== "open") {
      return { success: false as const, error: "Check-in for this event is closed." }
    }
    const isAlternate = isQuorumAlternate(parsed.data.servicePosition, parsed.data.representation)
    const seatKey = buildQuorumSeatKey(parsed.data)
    const submittedAt = await appendQuorumSubmission({
      event,
      submissionId,
      submittedAt: new Date().toISOString(),
      registration: parsed.data,
      isAlternate,
      seatKey,
    })
    await refreshQuorumCounts(event.eventKey)

    const checkIn = await getQuorumAdminRows(event.spreadsheetId)
      .then((rows) => summarizeQuorumCheckIn(rows, submissionId, true))
      .catch((error) => {
        console.error("Quorum confirmation details unavailable", getRedactedErrorMetadata(error))
        return null
      })
    const fallback: QuorumCheckInSummary = {
      name: parsed.data.name,
      district: parsed.data.district,
      servicePosition: parsed.data.servicePosition,
      positionDetail: quorumPositionHasDetail(parsed.data.servicePosition) ? parsed.data.positionDetail : "",
      representation: isAlternate ? "alternate" : "primary",
      votingStatus: null,
      canEdit: false,
    }
    return {
      success: true as const,
      checkIn: { ...(checkIn ?? fallback), canEdit: !!receiptKey && checkIn?.canEdit === true },
      expiresAt: Date.parse(submittedAt) + QUORUM_RECEIPT_TTL_MS,
    }
  } catch (error) {
    const checkInError = error instanceof QuorumCheckInError ? error : null
    console.error("Quorum check-in failed", {
      ...getRedactedErrorMetadata(error),
      eventKey: parsedEventKey.data,
      code: checkInError?.code ?? "unconfirmed",
      upstreamStatus: checkInError?.upstreamStatus,
    })
    switch (checkInError?.code) {
      case "details_changed":
        return { success: false as const, error: "This check-in was started with different details. Restore your original details and select Complete check-in again, or ask an event administrator to check your attendance." }
      case "row_occupied":
        return { success: false as const, error: "Your assigned spreadsheet row is already in use. Ask an event administrator to check your attendance." }
      case "sheet_unavailable":
        return { success: false as const, error: "The check-in spreadsheet is temporarily unavailable. Keep the same details and select Complete check-in again in a moment." }
      default:
        return { success: false as const, error: QUORUM_CHECK_IN_UNCONFIRMED }
    }
  }
}

// The row ID is derived from the receipt key so knowledge of a spreadsheet ID alone grants no access.
async function loadQuorumReceipt(eventKey: string, receiptKey: string) {
  if (!quorumEventKeySchema.safeParse(eventKey).success || !isQuorumReceiptKey(receiptKey)) return null
  const submissionId = await quorumReceiptSubmissionId(eventKey, receiptKey)
  const db = await getDb()
  const reservation = await getQuorumReservation(db.$client, eventKey, submissionId)
  if (!reservation) return null

  const expiresAt = Date.parse(reservation.submittedAt) + QUORUM_RECEIPT_TTL_MS
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null
  const event = await getQuorumEventByKey(eventKey)
  if (!event) return null

  const rows = await getQuorumAdminRows(event.spreadsheetId)
  return { event, rows, submissionId }
}

export async function restoreQuorumCheckIn(eventKey: string, receiptKey: string) {
  try {
    const receipt = await loadQuorumReceipt(eventKey, receiptKey)
    const checkIn = receipt && summarizeQuorumCheckIn(receipt.rows, receipt.submissionId, receipt.event.status === "open")
    return checkIn ? { status: "found" as const, checkIn } : { status: "missing" as const }
  } catch (error) {
    console.error("Quorum confirmation could not be restored", getRedactedErrorMetadata(error))
    return { status: "unavailable" as const }
  }
}

export async function saveQuorumCheckInEdit(eventKey: string, receiptKey: string, data: QuorumCheckInEditInput) {
  const parsed = quorumCheckInEditSchema.safeParse(data)
  if (!parsed.success) {
    return { success: false as const, error: parsed.error.errors[0]?.message ?? "Check your details and try again." }
  }

  try {
    const receipt = await loadQuorumReceipt(eventKey, receiptKey)
    if (!receipt) return { success: false as const, error: "This check-in is no longer available to edit." }
    if (receipt.event.status !== "open") return { success: false as const, error: "Check-in for this event is closed." }

    const row = receipt.rows.find((candidate) => candidate.submissionId === receipt.submissionId)
    if (!row || !row.counted || row.adminVotingOverride) {
      return { success: false as const, error: "Ask an event administrator to update this check-in." }
    }

    const updated = await updateQuorumCheckIn(receipt.event, row, parsed.data)
    await refreshQuorumCounts(receipt.event.eventKey)
    const rows = receipt.rows.map((candidate) => candidate === row ? updated : candidate)
    return { success: true as const, checkIn: summarizeQuorumCheckIn(rows, receipt.submissionId, true)! }
  } catch (error) {
    console.error("Quorum check-in edit failed", getRedactedErrorMetadata(error))
    return { success: false as const, error: "We couldn’t confirm your changes. Try saving again." }
  }
}
