export const QUORUM_CHECK_IN_UNCONFIRMED =
  "We couldn’t confirm your check-in. Keep the same details and select Complete check-in again. If it still fails, ask an event administrator to check your attendance."

export class QuorumCheckInError extends Error {
  constructor(
    readonly code: "details_changed" | "row_occupied" | "sheet_unavailable",
    message: string,
    readonly upstreamStatus?: number,
  ) {
    super(message)
    this.name = "QuorumCheckInError"
  }
}
