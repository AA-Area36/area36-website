// @vitest-environment node

import { describe, expect, it } from "vitest"
import packageJson from "./package.json"
import { readFileSync } from "node:fs"

describe("deployment safety gates", () => {
  it("applies remote D1 migrations after a successful build and before deploying the Worker", () => {
    expect(packageJson.scripts["db:migrate:remote"]).toBe("wrangler d1 migrations apply DB --remote")
    expect(packageJson.scripts.deploy).toBe("pnpm run deploy:production")
    expect(packageJson.scripts["deploy:production"]).toMatch(
      /^opennextjs-cloudflare build && pnpm db:migrate:remote && wrangler deploy$/
    )
  })

  it("deploys staging with explicitly scoped migrations and independent storage", () => {
    expect(packageJson.scripts["deploy:staging"]).toBe("opennextjs-cloudflare build --env staging && pnpm db:migrate:staging && wrangler deploy --env staging")
    expect(packageJson.scripts["db:migrate:staging"]).toBe("wrangler d1 migrations apply DB --env staging --remote")
    const config = readFileSync(new URL("./wrangler.jsonc", import.meta.url), "utf8")
    const staging = config.slice(config.indexOf('"staging":'))
    expect(staging).toContain('"name": "area36-website-staging"')
    expect(staging).not.toContain('"database_id": "646074b4-8660-4ab4-98aa-54511636bc0e"')
    expect(staging).toContain('"TREATMENT_NOTIFICATIONS_ENABLED": "0"')
    expect(staging).toContain('"crons": []')
  })
})
