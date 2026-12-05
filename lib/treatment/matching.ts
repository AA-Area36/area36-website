import type { TreatmentContact, TreatmentRecipient } from "@/lib/db/schema"

function normalizeGender(value: string): string {
  const normalized = value.trim().toLowerCase()
  if (["male", "m", "man", "men"].includes(normalized)) return "male"
  if (["female", "f", "woman", "women"].includes(normalized)) return "female"
  return normalized
}

export function rankTreatmentContacts(recipient: TreatmentRecipient, contacts: TreatmentContact[]) {
  return contacts.filter((contact) => contact.active && !contact.sourceIncomplete).map((contact) => {
    let score = 0
    const reasons: string[] = []
    const validZips = /^\d{5}(?:-\d{4})?$/.test(contact.zipCode) && /^\d{5}(?:-\d{4})?$/.test(recipient.zipCode)
    if (validZips && contact.zipCode.slice(0, 5) === recipient.zipCode.slice(0, 5)) {
      score += 100
      reasons.push("Same ZIP")
    } else if (validZips && contact.zipCode.slice(0, 3) === recipient.zipCode.slice(0, 3)) {
      score += 40
      reasons.push("Nearby ZIP")
    }
    if (contact.city.trim() && contact.city.trim().toLowerCase() === recipient.city.trim().toLowerCase()) {
      score += 60
      reasons.push("Same city")
    }
    if (normalizeGender(contact.gender) && normalizeGender(contact.gender) === normalizeGender(recipient.gender)) {
      score += 30
      reasons.push("Same gender")
    }
    if (contact.age != null && recipient.age != null && Math.abs(contact.age - recipient.age) <= 10) {
      score += 15
      reasons.push("Similar age")
    }
    return { contact, score, reasons }
  }).sort((a, b) => b.score - a.score || a.contact.lastName.localeCompare(b.contact.lastName) || a.contact.firstName.localeCompare(b.contact.firstName))
}
