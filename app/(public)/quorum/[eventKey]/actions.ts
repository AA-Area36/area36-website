"use server"

import { quorumEventKeySchema, quorumRegistrationSchema, type QuorumRegistrationInput } from "@/lib/schemas/quorum"
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit"
import { verifyRecaptcha } from "@/lib/security/recaptcha"
import { QUORUM_CHECK_IN_UNCONFIRMED, QuorumCheckInError } from "@/lib/quorum/check-in-errors"
import { buildQuorumSeatKey } from "@/lib/quorum/classification"
import { appendQuorumSubmission, getQuorumEventByKey } from "@/lib/quorum/google"
import { invalidateEdgeCache } from "@/lib/cache/edge-cache"
import { getRedactedErrorMetadata } from "@/lib/api/error-response"

export async function submitQuorumRegistration(eventKey: string, data: QuorumRegistrationInput, submissionId: string) {
  if (!/^[A-Za-z0-9_-]{18}$/.test(submissionId ?? "")) return { success: false as const, error: "Refresh the check-in form and try again." }
  const parsedEventKey = quorumEventKeySchema.safeParse(eventKey)
  if (!parsedEventKey.success) {
    return { success: false as const, error: "Check-in for this event is unavailable." }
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
    const isAlternate =
      parsed.data.servicePosition === "alt_gsr" ||
      parsed.data.servicePosition === "alt_dcm" ||
      ((parsed.data.servicePosition === "area_officer" ||
        parsed.data.servicePosition === "area_committee_chair") &&
        parsed.data.representation === "alternate")
    const seatKey = buildQuorumSeatKey(parsed.data)
    await appendQuorumSubmission({
      event,
      submissionId,
      submittedAt: new Date().toISOString(),
      registration: parsed.data,
      isAlternate,
      seatKey,
    })
    try {
      await invalidateEdgeCache(`quorum:summary:${parsedEventKey.data}`)
    } catch (error) {
      // Attendance is durable already; a cache failure must not invite another check-in.
      console.error("Quorum summary refresh pending", getRedactedErrorMetadata(error))
    }
    return { success: true as const }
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
