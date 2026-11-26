# The AdNest API as a container image. Build from the repository root:
#   docker build -t adnest-api .
# The web app is not in this image; it is built to static files and hosted separately.
# Settings come from the host's environment variables (see docs/DEPLOYMENT.md); no .env
# file is copied in, and .dockerignore keeps them out of the build.

FROM node:22-slim AS base
# The same major version of pnpm that CI uses.
RUN npm install --global pnpm@12 && npm cache clean --force
WORKDIR /repo
# Only what installing needs, so this layer is reused until a dependency changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/

# --- Build: all of the API's dependencies, then bundle it to apps/api/dist ---
FROM base AS build
RUN pnpm install --frozen-lockfile --filter "@adnest/api..."
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @adnest/api build

# --- Run: only the packages the running API needs, plus the bundle ---
FROM base AS run
ENV NODE_ENV=production
# pnpm's download store is removed in the same step: the installed packages stay, and the
# image is a few hundred MB smaller.
RUN pnpm install --frozen-lockfile --prod --filter "@adnest/api..." \
  && rm -rf "$(pnpm store path)" /root/.cache
COPY --from=build /repo/apps/api/dist apps/api/dist
WORKDIR /repo/apps/api
# Not root.
USER node
# The API listens on PORT (4000 unless the host sets another).
EXPOSE 4000
# node directly, not pnpm, so the host's stop signal reaches the API and it shuts down cleanly.
CMD ["node", "dist/server.js"]
