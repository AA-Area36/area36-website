import { describe, expect, it } from "vitest"
import { authCookieOverrides } from "./cookies"

describe("environment session isolation", () => {
  it("uses secure host-scoped staging cookies with a distinct session name", () => {
    const cookies = authCookieOverrides("staging", true)!
    expect(cookies.sessionToken).toMatchObject({ name: "__Secure-a36-staging.session-token", options: { httpOnly: true, secure: true, sameSite: "lax", path: "/" } })
    expect(cookies.sessionToken.options).not.toHaveProperty("domain")
    expect(cookies.callbackUrl.options).not.toHaveProperty("domain")
  })
  it("preserves production subdomain sessions and default local cookies", () => {
    expect(authCookieOverrides(undefined, true)?.sessionToken.options).toEqual({ domain: ".area36.org" })
    expect(authCookieOverrides(undefined, false)).toBeUndefined()
  })
})
