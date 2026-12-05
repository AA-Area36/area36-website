export function authCookieOverrides(environment: string | undefined, production: boolean) {
  if (environment === "staging") {
    // Staging has its own database and must not overwrite the production
    // session cookie shared by area36.org and the district subdomains.
    const options = { httpOnly: true, sameSite: "lax" as const, path: "/", secure: true }
    return {
      sessionToken: { name: "__Secure-a36-staging.session-token", options },
      callbackUrl: { name: "__Secure-a36-staging.callback-url", options },
    }
  }
  if (!production) return undefined
  return {
    sessionToken: { options: { domain: ".area36.org" } },
    callbackUrl: { options: { domain: ".area36.org" } },
  }
}
