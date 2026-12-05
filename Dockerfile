# ── Stage 1: Install dependencies ─────────────────────────────────────────────
# This project uses pnpm (see "packageManager" in package.json); there is no
# package-lock.json, so npm ci cannot install it.
# Base image from AWS's public mirror of the Docker official images: Railway's
# shared builders hit Docker Hub's anonymous pull limit (429 Too Many
# Requests on node:22-alpine), failing deploys before the build started.
# Debian (bookworm-slim), not Alpine: Rally Point's announcer voices (kokoro-js →
# onnxruntime-node, lib/rally-voice-render.ts) ship glibc binaries only.
FROM public.ecr.aws/docker/library/node:22-bookworm-slim AS deps
WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

# ── Stage 2: Build ────────────────────────────────────────────────────────────
FROM public.ecr.aws/docker/library/node:22-bookworm-slim AS builder
WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

# Only NEXT_PUBLIC_* variables are baked into the client JS bundle at build
# time. Runtime-only secrets (service role keys, API keys, webhooks) are never
# present during the build — Railway injects them when the container starts.
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_PLATFORM_DOMAIN
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY

ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY \
    NEXT_PUBLIC_PLATFORM_DOMAIN=$NEXT_PUBLIC_PLATFORM_DOMAIN \
    NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL \
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=$NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY \
    STANDALONE=1

COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm build && cp -r .next/static .next/standalone/.next/static

# ── Stage 3: Production runtime ───────────────────────────────────────────────
FROM public.ecr.aws/docker/library/node:22-bookworm-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3000

COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
# Cron runner — lets the scheduled jobs be invoked from this image too
# (e.g. `railway run node scripts/run-cron.mjs reminders`). Dockerfile.cron
# builds a far smaller image for the dedicated cron services.
COPY --from=builder /app/scripts/run-cron.mjs ./scripts/run-cron.mjs

EXPOSE 3000
CMD ["node", "server.js"]
