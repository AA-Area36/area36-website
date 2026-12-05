import { detectLocaleFromAcceptLanguage } from "@/lib/i18n/accept-language"
import {
  DEFAULT_LOCALE,
  isLocale,
  LOCALE_COOKIE,
} from "@/lib/i18n/locales"
import { getDistrictSiteForMiddleware } from "@/lib/district/sites-middleware"

const EDGE_CACHE_CONTROL =
  "public, max-age=0, s-maxage=300, stale-while-revalidate=3600"
// Invalidate pages rendered with the former public event DTO, independently of D1 content edits.
const PUBLIC_HTML_CACHE_SCHEMA = "2"

type PublicHtmlCacheEnv = {
  PUBLIC_HTML_CACHE_ENABLED?: string
  PUBLIC_HTML_CACHE_HOSTS?: string
  DB?: D1Database
}

type CacheContext = {
  waitUntil(promise: Promise<unknown>): void
}

type CacheStore = Pick<Cache, "match" | "put">

function parseCookies(value: string | null): {
  values: Map<string, string>
  hasDuplicate: boolean
} {
  const parsed = new Map<string, string>()
  let hasDuplicate = false
  for (const part of value?.split(";") ?? []) {
    const separator = part.indexOf("=")
    if (separator <= 0) continue
    const name = part.slice(0, separator).trim()
    const cookieValue = part.slice(separator + 1).trim()
    if (name) {
      if (parsed.has(name)) hasDuplicate = true
      parsed.set(name, cookieValue)
    }
  }
  return { values: parsed, hasDuplicate }
}

function allowedHosts(env: PublicHtmlCacheEnv): Set<string> {
  return new Set(
    (env.PUBLIC_HTML_CACHE_HOSTS ?? "area36.org,www.area36.org")
      .split(",")
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
  )
}

export function getPublicHtmlCacheKey(
  request: Request,
  env: PublicHtmlCacheEnv,
): Request | null {
  if (env.PUBLIC_HTML_CACHE_ENABLED !== "1") return null
  if (request.method !== "GET") return null
  if (request.headers.has("authorization")) return null

  const url = new URL(request.url)
  if (!allowedHosts(env).has(url.hostname.toLowerCase())) return null
  if (url.search) return null
  if (
    url.pathname.startsWith("/admin") ||
    url.pathname.startsWith("/api") ||
    url.pathname === "/elections" ||
    url.pathname.startsWith("/elections/") ||
    /^\/quorum\/[^/]+(?:\/dashboard)?\/?$/.test(url.pathname) ||
    url.pathname.startsWith("/_next") ||
    url.pathname === "/favicon.ico"
  ) {
    return null
  }

  const accept = request.headers.get("accept")
  if (!accept?.includes("text/html")) return null
  if (
    request.headers.has("rsc") ||
    request.headers.has("next-router-prefetch") ||
    request.headers.get("purpose") === "prefetch"
  ) return null

  const parsedCookies = parseCookies(request.headers.get("cookie"))
  if (parsedCookies.hasDuplicate) return null
  const cookies = parsedCookies.values
  if ([...cookies.keys()].some((name) => name !== LOCALE_COOKIE)) return null

  const cookieLocale = cookies.get(LOCALE_COOKIE)
  const locale = isLocale(cookieLocale)
    ? cookieLocale
    : detectLocaleFromAcceptLanguage(request.headers.get("accept-language")) ??
      DEFAULT_LOCALE

  const cacheUrl = new URL(url)
  cacheUrl.searchParams.set("__a36_cache_locale", locale)
  cacheUrl.searchParams.set("__a36_cache_schema", PUBLIC_HTML_CACHE_SCHEMA)

  return new Request(cacheUrl, {
    method: "GET",
    headers: {
      accept: "text/html",
    },
  })
}

function districtNumberFromCacheHost(hostname: string): number | null {
  const match = /^d([1-9]|[12][0-9]|3[0-6])\.area36\.org$/i.exec(hostname)
  return match ? Number(match[1]) : null
}

async function getConfiguredPublicHtmlCacheKey(
  request: Request,
  env: PublicHtmlCacheEnv,
): Promise<Request | null> {
  const directKey = getPublicHtmlCacheKey(request, env)
  if (directKey) return directKey

  const url = new URL(request.url)
  const districtNumber = districtNumberFromCacheHost(url.hostname)
  if (!districtNumber) return null

  const site = await getDistrictSiteForMiddleware(env, districtNumber)
  if (!site?.enabled || site.mode !== "hosted") return null

  const configuredHosts = env.PUBLIC_HTML_CACHE_HOSTS ?? "area36.org,www.area36.org"
  return getPublicHtmlCacheKey(request, {
    ...env,
    PUBLIC_HTML_CACHE_HOSTS: `${configuredHosts},${url.hostname}`,
  })
}

function canStorePublicHtml(response: Response): boolean {
  if (response.status !== 200) return false
  if (!response.headers.get("content-type")?.includes("text/html")) return false
  if (response.headers.has("set-cookie")) return false
  if (response.headers.get("vary")?.trim() === "*") return false
  return true
}

function withCacheStatus(response: Response, status: "HIT" | "MISS"): Response {
  const headers = new Headers(response.headers)
  // Every navigation must reach this Worker to select the current revision.
  // Only our explicitly stored Cache API copy receives the five-minute TTL.
  headers.set("cache-control", "public, max-age=0, must-revalidate")
  headers.set("cloudflare-cdn-cache-control", "no-store")
  headers.set("x-area36-cache", status)
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

export async function serveWithPublicHtmlCache({
  request,
  env,
  ctx,
  cache,
  next,
}: {
  request: Request
  env: PublicHtmlCacheEnv
  ctx: CacheContext
  cache: CacheStore
  next: () => Promise<Response>
}): Promise<Response> {
  let configuredKey: Request | null
  try {
    configuredKey = await getConfiguredPublicHtmlCacheKey(request, env)
  } catch {
    return next()
  }
  if (!configuredKey) return next()

  // Do not memoize this read: triggers advance the singleton atomically with
  // every public-content mutation, including deletes and unpublishing.
  let revision: number | undefined
  try {
    const row = await env.DB?.prepare(
      "SELECT revision FROM public_html_revision WHERE id = 1"
    ).first<{ revision: number }>()
    revision = row?.revision
  } catch {
    // A missing migration or unavailable D1 must not serve an old snapshot.
    return next()
  }
  if (!Number.isSafeInteger(revision) || revision === undefined || revision < 0) return next()
  const cacheUrl = new URL(configuredKey.url)
  cacheUrl.searchParams.set("__a36_cache_revision", String(revision))
  const cacheKey = new Request(cacheUrl, configuredKey)

  const cached = await cache.match(cacheKey)
  if (cached) return withCacheStatus(cached, "HIT")

  const response = await next()
  if (!canStorePublicHtml(response)) return response

  const headers = new Headers(response.headers)
  headers.delete("set-cookie")
  headers.delete("x-request-id")
  headers.set("cache-control", EDGE_CACHE_CONTROL)
  headers.set("cloudflare-cdn-cache-control", EDGE_CACHE_CONTROL)
  headers.set("x-area36-cache", "MISS")

  const cacheableResponse = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
  ctx.waitUntil(cache.put(cacheKey, cacheableResponse.clone()))
  return withCacheStatus(cacheableResponse, "MISS")
}
