import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ getSession: vi.fn(), hasPermission: vi.fn(), isAreaAdmin: vi.fn() }))
vi.mock("@/lib/auth", () => ({ getSession: mocks.getSession }))
vi.mock("@/lib/auth/rbac", () => ({
  hasPermission: mocks.hasPermission,
  isEffectivelyAreaAdmin: mocks.isAreaAdmin,
}))

import { requireTreatmentSession } from "./guards"

const session = { user: { id: "test-coordinator", email: "coordinator@example.test" } }

beforeEach(() => {
  vi.resetAllMocks()
  mocks.getSession.mockResolvedValue(session)
  mocks.isAreaAdmin.mockResolvedValue(false)
})

describe("Treatment access boundaries", () => {
  it("requires sign-in", async () => {
    mocks.getSession.mockResolvedValue(null)
    expect(await requireTreatmentSession("view")).toBeNull()
    expect(mocks.hasPermission).not.toHaveBeenCalled()
  })

  it("allows read-only treatment access without granting mutations or exports", async () => {
    mocks.hasPermission.mockImplementation(async (_session, permission) => permission === "treatment:view")
    expect(await requireTreatmentSession("view")).toEqual(session)
    for (const permission of ["edit", "match", "export", "delete"] as const) {
      expect(await requireTreatmentSession(permission)).toBeNull()
    }
  })

  it("does not accept Corrections permissions as Treatment access", async () => {
    mocks.hasPermission.mockImplementation(async (_session, permission) => permission.startsWith("corrections:"))
    expect(await requireTreatmentSession("view")).toBeNull()
    expect(await requireTreatmentSession("edit")).toBeNull()
  })

  it("keeps effective Area Admin access", async () => {
    mocks.isAreaAdmin.mockResolvedValue(true)
    expect(await requireTreatmentSession("delete")).toEqual(session)
  })
})
