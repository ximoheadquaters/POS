# The POS server for one client. Build it once per version, then every client host runs it.
#   docker build --build-arg APP_VERSION=1.0.0 -t ximo-pos-server:1.0.0 .
FROM node:24-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @ximo/api...
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @ximo/shared build && pnpm --filter @ximo/api build \
  && pnpm --filter @ximo/api deploy --prod --legacy /server
# pnpm links the shared package back to /repo, which the final image does not have.
RUN rm /server/node_modules/@ximo/shared && mkdir /server/node_modules/@ximo/shared \
  && cp -r packages/shared/package.json packages/shared/dist /server/node_modules/@ximo/shared/

FROM node:24-alpine
ARG APP_VERSION=dev
ENV NODE_ENV=production APP_VERSION=$APP_VERSION
WORKDIR /server
COPY --from=build --chown=node:node /server/package.json ./
COPY --from=build --chown=node:node /server/node_modules ./node_modules
COPY --from=build --chown=node:node /server/dist ./dist
# Fail the build, not the client's server, when something is missing.
RUN node -e "import('@ximo/shared').then(() => import('./dist/app.js'))"
USER node
EXPOSE 4000
CMD ["node", "dist/server.js"]
