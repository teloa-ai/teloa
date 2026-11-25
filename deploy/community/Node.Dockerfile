ARG NODE_IMAGE=node:24-bookworm@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496
FROM ${NODE_IMAGE} AS build
WORKDIR /src
RUN npm install --global pnpm@11.7.0 --no-audit --no-fund
RUN npm install --prefix /opt/teloa-build yaml@2.9.0 --no-audit --no-fund
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/teloa/protocol/package.json packages/teloa/protocol/
COPY packages/teloa/source-http/package.json packages/teloa/source-http/
COPY packages/teloa/node/package.json packages/teloa/node/
COPY packages/teloa/node-dsh-adapter/package.json packages/teloa/node-dsh-adapter/
COPY deploy/community/isolate-build.cjs /opt/teloa-build/isolate-build.cjs
RUN node /opt/teloa-build/isolate-build.cjs && pnpm install --frozen-lockfile
COPY packages/teloa/protocol/tsconfig*.json packages/teloa/protocol/
COPY packages/teloa/protocol/src packages/teloa/protocol/src
COPY packages/teloa/source-http/tsconfig*.json packages/teloa/source-http/
COPY packages/teloa/source-http/src packages/teloa/source-http/src
COPY packages/teloa/node/tsconfig*.json packages/teloa/node/
COPY packages/teloa/node/src packages/teloa/node/src
COPY packages/teloa/node-dsh-adapter/tsconfig*.json packages/teloa/node-dsh-adapter/
COPY packages/teloa/node-dsh-adapter/src packages/teloa/node-dsh-adapter/src
RUN pnpm --filter @teloa/node... build && pnpm --filter @teloa/node deploy --legacy --prod /opt/release \
 && chmod -R a+rX,go-w /opt/release
COPY --chmod=0444 deploy/community/verify-node-image.cjs /opt/teloa-build/verify-node-image.cjs
USER node
RUN node /opt/teloa-build/verify-node-image.cjs /opt/release

FROM ${NODE_IMAGE} AS runtime-base
WORKDIR /opt/teloa/node
COPY --from=build /opt/release ./

FROM runtime-base AS extension-host
LABEL ai.teloa.extension-host.protocol="1"
COPY --from=build /usr/local/lib/node_modules/pnpm /opt/teloa/pnpm
COPY --chmod=0444 deploy/community/extension-host.mjs ./lib/extension-host.mjs
RUN mkdir -p /var/lib/teloa/extension /run/teloa/extension && chown node:node /var/lib/teloa/extension
ENV HOME=/var/lib/teloa/extension NARB_DISABLE_NATIVE_CACHE=1 DSH_TELEMETRY_DISABLED=1
USER node
ENTRYPOINT ["node", "/opt/teloa/node/lib/extension-host.mjs"]

FROM runtime-base AS node
RUN mkdir -p /var/lib/teloa/node /var/lib/teloa/enrollment /work && chown node:node /var/lib/teloa/node /var/lib/teloa/enrollment /work
ENV TELOA_NODE_DATABASE=/var/lib/teloa/node/journal.sqlite TELOA_DSH_HOME=/var/lib/teloa/node/dsh TELOA_NODE_WORKSPACE=/work TELOA_NODE_KIND=container
USER node
ENTRYPOINT ["node", "/opt/teloa/node/lib/cli.js"]
