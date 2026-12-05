import { nanoid } from "nanoid"
import { isQuorumReceiptKey, quorumReceiptSubmissionId } from "@/lib/quorum/receipt"

type CheckInAttempt = { submissionId: string; receiptKey?: string }
type SavedReceipt = { submissionId: string; receiptKey: string; expiresAt: number }

function attemptStorageKey(eventKey: string) {
  return `quorum-check-in:${eventKey}`
}

function receiptStorageKey(eventKey: string) {
  return `quorum-receipt:${eventKey}`
}

function isSubmissionId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{18}$/.test(value)
}

export async function getQuorumCheckInAttempt(eventKey: string): Promise<CheckInAttempt> {
  try {
    const saved = sessionStorage.getItem(attemptStorageKey(eventKey))
    if (isSubmissionId(saved)) return { submissionId: saved }
    if (saved) {
      const attempt = JSON.parse(saved) as CheckInAttempt | null
      if (isSubmissionId(attempt?.submissionId) && isQuorumReceiptKey(attempt?.receiptKey)) return attempt
    }
  } catch { /* Browser storage can be unavailable. */ }

  const receiptKey = nanoid(32)
  const submissionId = await quorumReceiptSubmissionId(eventKey, receiptKey)
  const attempt = { submissionId, receiptKey }
  try { sessionStorage.setItem(attemptStorageKey(eventKey), JSON.stringify(attempt)) } catch { /* The form retains the attempt in memory. */ }
  return attempt
}

export function readQuorumCheckInReceipt(eventKey: string): SavedReceipt | null {
  try {
    const raw = localStorage.getItem(receiptStorageKey(eventKey))
    if (!raw) return null
    const receipt = JSON.parse(raw) as SavedReceipt | null
    if (isSubmissionId(receipt?.submissionId) && isQuorumReceiptKey(receipt?.receiptKey) &&
      Number.isFinite(receipt.expiresAt) && receipt.expiresAt > Date.now()) return receipt
  } catch { /* Treat unreadable browser storage as an absent receipt. */ }

  clearQuorumCheckInReceipt(eventKey)
  return null
}

export function storeQuorumCheckInReceipt(eventKey: string, attempt: CheckInAttempt, expiresAt: number) {
  if (attempt.receiptKey && expiresAt > Date.now()) {
    const receipt: SavedReceipt = { ...attempt, receiptKey: attempt.receiptKey, expiresAt }
    try { localStorage.setItem(receiptStorageKey(eventKey), JSON.stringify(receipt)) } catch { /* Keep the current confirmation in memory. */ }
  }
  clearQuorumCheckInAttempt(eventKey)
}

export function clearQuorumCheckInAttempt(eventKey: string) {
  try { sessionStorage.removeItem(attemptStorageKey(eventKey)) } catch { /* Browser storage can be unavailable. */ }
}

export function clearQuorumCheckInReceipt(eventKey: string) {
  try { localStorage.removeItem(receiptStorageKey(eventKey)) } catch { /* Browser storage can be unavailable. */ }
}
