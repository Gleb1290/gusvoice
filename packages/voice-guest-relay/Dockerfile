# Build from the repository root with its frozen workspace lockfile.
FROM node:24.22.3-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54 AS deps

ARG NPM_REGISTRY=https://registry.npmjs.org
ENV COREPACK_NPM_REGISTRY=$NPM_REGISTRY \
    NPM_CONFIG_REGISTRY=$NPM_REGISTRY
RUN corepack enable && corepack prepare pnpm@9.12.3 --activate
ENV COREPACK_ENABLE_NETWORK=0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
COPY packages/voice-guest-relay/package.json ./packages/voice-guest-relay/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter @gusvoice/voice-guest-relay install --frozen-lockfile --prod --store-dir=/pnpm/store

FROM node:24.22.3-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54
ENV NODE_ENV=production
WORKDIR /app/packages/voice-guest-relay
COPY --from=deps /app/node_modules /app/node_modules
COPY --from=deps /app/packages/voice-guest-relay/node_modules ./node_modules
COPY packages/voice-guest-relay/package.json ./
COPY packages/voice-guest-relay/src ./src
USER node
CMD ["node", "src/index.ts"]
