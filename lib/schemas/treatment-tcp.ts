import { z } from "zod"

const name = z.string().trim().min(1, "Name is required").max(120)
const phone = z.string().trim().min(1, "Phone number is required").max(40)
const age = z.string().trim().regex(/^\d{1,3}$/, "Enter your age in years").refine((value) => Number(value) >= 1 && Number(value) <= 120, "Age must be between 1 and 120")
const gender = z.string().trim().min(1, "Gender is required").max(80)
const city = z.string().trim().min(1, "City is required").max(120)
const zipCode = z.string().trim().regex(/^\d{5}(?:-\d{4})?$/, "Enter a 5-digit ZIP or ZIP+4")
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date").refine((value) => {
  const parsed = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}, "Enter a valid date")

export const newcomerFormSchema = z.object({
  firstName: name,
  lastName: name,
  phone,
  age,
  gender,
  dischargeDate: date,
  city,
  zipCode,
  treatmentFacility: z.string().trim().min(1, "Treatment facility is required").max(200),
  treatmentFacilityPhone: phone,
  treatmentFacilityAddress: z.string().trim().min(1, "Treatment facility address is required").max(500),
  recaptchaToken: z.string(),
})

export const volunteerFormSchema = z.object({
  firstName: name,
  lastName: name,
  phone,
  email: z.string().trim().email("Please enter a valid email address").max(254),
  age,
  gender,
  city,
  zipCode,
  homeGroup: z.string().trim().min(1, "Home group is required").max(200),
  homeGroupCity: city,
  sobrietyDate: date,
  recaptchaToken: z.string(),
})

export type NewcomerFormData = z.infer<typeof newcomerFormSchema>
export type VolunteerFormData = z.infer<typeof volunteerFormSchema>

// A coordinator can update an imported record without inventing missing data.
// Public forms and newly created records continue to use the strict schemas.
const legacyText = z.string().trim().max(500)
const legacyAge = age.or(z.literal(""))
export const legacyContactEditSchema = volunteerFormSchema.omit({ recaptchaToken: true }).extend({
  lastName: legacyText,
  phone: legacyText,
  email: legacyText,
  age: legacyAge,
  gender: legacyText,
  city: legacyText,
  zipCode: zipCode.or(z.literal("")),
  homeGroup: legacyText,
  homeGroupCity: legacyText,
  sobrietyDate: date.or(z.literal("")),
})
export const legacyRecipientEditSchema = newcomerFormSchema.omit({ recaptchaToken: true }).extend({
  lastName: legacyText,
  phone: legacyText,
  age: legacyAge,
  gender: legacyText,
  dischargeDate: date.or(z.literal("")),
  city: legacyText,
  zipCode: zipCode.or(z.literal("")),
  treatmentFacility: legacyText,
  treatmentFacilityPhone: legacyText,
  treatmentFacilityAddress: legacyText,
})
