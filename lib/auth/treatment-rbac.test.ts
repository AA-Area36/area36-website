// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { drizzle } from "drizzle-orm/d1"
import { eq } from "drizzle-orm"
import { createSqliteD1 } from "@/tests/helpers/sqlite-d1"
import * as schema from "@/lib/db/schema"

const mocks = vi.hoisted(() => ({ getDb: vi.fn() }))
vi.mock("@/lib/db", () => ({ getDb: mocks.getDb }))
vi.mock("./local-view-as", () => ({ getLocalViewAsProfileForSession: vi.fn().mockResolvedValue(null) }))
import { getEffectivePermissions } from "./rbac"

let adapter: ReturnType<typeof createSqliteD1>
let db: ReturnType<typeof drizzle<typeof schema>>
beforeEach(() => {
  adapter = createSqliteD1()
  adapter.sqlite.exec("PRAGMA foreign_keys = ON")
  adapter.migrate()
  db = drizzle(adapter.client, { schema })
  mocks.getDb.mockResolvedValue(db)
})
afterEach(() => { adapter.sqlite.close(); vi.clearAllMocks() })

describe("Treatment role persistence against migrated D1 schema", () => {
  it.each([
    ["ttcc@area36.org", ["treatment:delete", "treatment:edit", "treatment:export", "treatment:match", "treatment:view"]],
    ["treatment@area36.org", ["treatment:view"]],
    ["alttreatment@area36.org", ["treatment:view"]],
    ["corrections@area36.org", []],
  ] as const)("resolves and persists the intended Treatment permissions for %s", async (email, expected) => {
    const user = await db.select().from(schema.users).where(eq(schema.users.email, email)).get()
    const id = user?.id ?? "test-" + email
    if (!user) await db.insert(schema.users).values({ id, email })
    const permissions = await getEffectivePermissions({ user: { id, email, isAreaAdmin: false } })
    expect([...permissions].filter((permission) => permission.startsWith("treatment:")).sort()).toEqual(expected)
    const access = await db.select().from(schema.appUserAccess).where(eq(schema.appUserAccess.userId, id)).get()
    expect(access?.roleKey).toBe("chair")
    expect(JSON.parse(access!.additionalPermissionsJson).filter((permission: string) => permission.startsWith("treatment:")).sort()).toEqual(expected)
  })
})
