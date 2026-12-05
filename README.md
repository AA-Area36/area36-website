This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Site search

The header search opens `/search`. Results show documents and forms first, then
pages and sections, then matches in general page copy. District results open the
matching card in the district directory.

MiniSearch indexes localized public page copy and document metadata from the
existing Google Drive catalogs. Searchable document fields include titles,
descriptions, and categories. File contents and scanned text are outside the
index. Document previews and downloads use the existing file-access workflow,
including password checks.

## Treatment TCP

Treatment TCP forms save new volunteer and newcomer submissions before notifying
the coordinator. The dashboard at `/admin/treatment` supports editing, matching,
completion tracking, and spreadsheet exports. `ttcc@area36.org` has full Treatment
access; `treatment@area36.org` and `alttreatment@area36.org` have read-only access.
Existing email-only submissions are not imported.

Apply migrations through `0034_treatment_legacy_import.sql` before using the dashboard. For local
development, run `pnpm exec wrangler d1 migrations apply DB --local`. The production
deployment script below applies pending migrations automatically.

Saved legacy Treatment pages can be validated and assembled into a private source
snapshot with `python3 scripts/prepare-treatment-migration.py --source <directory>
--output <private-json-path>`. Keep source exports and snapshots in the ignored
`.codex/` directory. The tool checks original identifiers and active status, keeps
historical report rows, and requires all contact detail pages. `--allow-incomplete`
creates a review snapshot with explicit blockers for unavailable records. Database
import uses `python3 scripts/import-treatment.py --snapshot <snapshot-json>
--output <private-sql-path>`. Incomplete snapshots require `--allow-incomplete`;
summary-only contacts remain inactive and cannot be matched. Unknown ages stay
empty, original fields are retained, shared emails remain separate people, and
historical report rows retain their original values and duplicates. For open
requests, the report supplies the received date when the matching rows agree.
Import SQL uses stable source IDs and never replaces existing coordinator work
on a rerun.

After backing up local D1, apply the generated SQL with `pnpm exec wrangler d1
execute DB --local --file <private-sql-path>`. Reconcile the result with
`python3 scripts/verify-treatment-import.py --snapshot <snapshot-json> --sqlite
<local-d1-sqlite-path>`. The verifier compares every mapped field, original record,
report row, and foreign key. It also accepts a private `--sql-export` from staging.

Local Cloudflare integrations read `.dev.vars`; keep that file private and ignored.
Set `TREATMENT_NOTIFICATIONS_ENABLED="0"` for QA to save sign-ups without sending
coordinator emails.

## Staging

`pnpm deploy:staging` builds, migrates, and deploys only the `staging` Wrangler
environment at `https://staging.area36.org`. It has independent D1/R2 bindings,
host-scoped session cookies, separate signing secrets, no scheduled jobs, and
Treatment email delivery disabled. Production bindings are unchanged.

Provision the staging Worker secrets with `wrangler secret bulk <private-json>
--env staging`. Use independent `AUTH_SECRET` and `UNLOCK_COOKIE_SECRET` values.
The Google OAuth client must allow
`https://staging.area36.org/api/auth/callback/google` for staging sign-in.
Apply a reviewed import only with the explicitly scoped command `pnpm exec wrangler
d1 execute DB --env staging --remote --file <private-sql-path>`.

## Deploy to Cloudflare

Deploy the application with the repository script:

```bash
pnpm deploy:production
```

This builds the OpenNext Worker, applies all pending production D1 migrations,
and deploys the Worker in that order. Do not run `pnpm deploy` or `wrangler
deploy` directly: the former invokes pnpm's unrelated workspace command, while
the latter bypasses migrations and can deploy code against an outdated schema.

Before or after a production deploy, confirm that no migrations remain pending:

```bash
pnpm exec wrangler d1 migrations list DB --remote
```
