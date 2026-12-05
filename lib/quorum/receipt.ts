export function isQuorumReceiptKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{32}$/.test(value)
}

export async function quorumReceiptSubmissionId(eventKey: string, receiptKey: string): Promise<string> {
  // Store a one-way identifier in the sheet. The full receipt key stays in the attendee’s browser.
  const message = new TextEncoder().encode(`area36-check-in:${eventKey}:${receiptKey}`)
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", message))
  return btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").slice(0, 18)
}
