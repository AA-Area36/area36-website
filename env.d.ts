/// <reference types="@cloudflare/workers-types" />

declare global {
  namespace NodeJS {
    interface ProcessEnv {
      AUTH_SECRET: string
      AUTH_GOOGLE_ID: string
      AUTH_GOOGLE_SECRET: string
      RECAPTCHA_SECRET_KEY: string
      NEXT_PUBLIC_RECAPTCHA_SITE_KEY: string
      GDRIVE_SERVICE_ACCOUNT_EMAIL: string
      GDRIVE_PRIVATE_KEY: string
      GDRIVE_PRIVATE_KEY_ID: string
      GDRIVE_QUORUM_FOLDER_ID?: string
      GDRIVE_ELECTIONS_FOLDER_ID?: string
      QUORUM_DRIVE_OWNER_EMAIL?: string
      GMAIL_SENDER_EMAIL?: string
      NEXTAUTH_SECRET?: string
      UNLOCK_COOKIE_SECRET?: string
      UPLOAD_TOKEN_SECRET?: string
      GOOGLE_ADMIN_IMPERSONATE_EMAIL?: string
      PUBLIC_HTML_CACHE_ENABLED?: string
      PUBLIC_HTML_CACHE_HOSTS?: string
      TREATMENT_NOTIFICATIONS_ENABLED?: string
    }
  }

  interface Window {
    grecaptcha?: {
      reset?: () => void
      execute?: (siteKey: string, options: { action: string }) => Promise<string>
    }
  }

  // Cloudflare environment bindings
  interface CloudflareEnv {
    APP_ENV?: string
    DB: D1Database
    ASSETS: Fetcher
    DRIVE_IMAGES: R2Bucket
    REPORTS_BUCKET: R2Bucket
    AUTH_SECRET: string
    NEXTAUTH_SECRET?: string
    UNLOCK_COOKIE_SECRET?: string
    UPLOAD_TOKEN_SECRET?: string
    AUTH_GOOGLE_ID: string
    AUTH_GOOGLE_SECRET: string
    RECAPTCHA_SECRET_KEY: string
    // Google Drive API credentials
    GDRIVE_SERVICE_ACCOUNT_EMAIL: string
    GDRIVE_PRIVATE_KEY: string
    GDRIVE_PRIVATE_KEY_ID: string
    // Google Drive folder IDs
    GDRIVE_ROOT_FOLDER_ID: string
    GDRIVE_NEWSLETTERS_FOLDER_ID: string
    GDRIVE_RESOURCES_FOLDER_ID: string
    GDRIVE_RECORDINGS_FOLDER_ID: string
    GDRIVE_COMMITTEES_FOLDER_ID: string
    GDRIVE_SERVICE_RESOURCES_FOLDER_ID: string
    GDRIVE_QUORUM_FOLDER_ID: string
    GDRIVE_ELECTIONS_FOLDER_ID?: string
    // Gmail API (uses same service account as Google Drive)
    GMAIL_SENDER_EMAIL: string
    QUORUM_DRIVE_OWNER_EMAIL?: string
    GOOGLE_ADMIN_IMPERSONATE_EMAIL?: string
    PUBLIC_HTML_CACHE_ENABLED?: string
    PUBLIC_HTML_CACHE_HOSTS?: string
    TREATMENT_NOTIFICATIONS_ENABLED?: string
  }
}

declare module "@opennextjs/cloudflare" {
  export function getCloudflareContext(options?: { async: true }): Promise<{ env: CloudflareEnv; ctx: ExecutionContext; cf: IncomingRequestCfProperties | undefined }>
  export function getCloudflareContext(options?: { async?: false }): { env: CloudflareEnv; ctx: ExecutionContext; cf: IncomingRequestCfProperties | undefined }
}

export {}
