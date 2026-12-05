import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { cache } from "react"
import { ReCaptchaProvider } from "@/components/recaptcha-provider"
import { getQuorumEventByKey } from "@/lib/quorum/google"
import { toPublicQuorumEvent } from "@/lib/quorum/types"
import { QuorumCheckInClient } from "./quorum-check-in-client"

type PageProps = { params: Promise<{ eventKey: string }> }
const loadQuorumEvent = cache((eventKey: string) => getQuorumEventByKey(eventKey).catch(() => null))

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { eventKey } = await params
  const event = await loadQuorumEvent(eventKey)
  return {
    title: event ? `${event.title} Check-In | Area 36` : "Event Check-In | Area 36",
    description: "Check in for an Area 36 service event.",
  }
}

export default async function QuorumCheckInPage({ params }: PageProps) {
  const { eventKey } = await params
  const event = await loadQuorumEvent(eventKey)
  if (!event) notFound()

  return (
    <ReCaptchaProvider>
      <QuorumCheckInClient event={toPublicQuorumEvent(event)} />
    </ReCaptchaProvider>
  )
}
