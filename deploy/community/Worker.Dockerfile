ARG NODE_IMAGE=node:24-bookworm@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496
FROM ${NODE_IMAGE} AS build
WORKDIR /src
RUN npm install --global pnpm@11.7.0 --no-audit --no-fund
RUN npm install --prefix /opt/teloa-build yaml@2.9.0 --no-audit --no-fund
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/teloa/protocol/package.json packages/teloa/protocol/
COPY packages/teloa/source-http/package.json packages/teloa/source-http/
COPY packages/teloa/sdk/package.json packages/teloa/sdk/
COPY packages/teloa/platform/package.json packages/teloa/platform/
COPY packages/teloa/worker/package.json packages/teloa/worker/
COPY deploy/community/isolate-build.cjs /opt/teloa-build/isolate-build.cjs
RUN node /opt/teloa-build/isolate-build.cjs && pnpm install --frozen-lockfile
COPY packages/teloa/sdk/ packages/teloa/sdk/
COPY packages/teloa/protocol/tsconfig*.json packages/teloa/protocol/
COPY packages/teloa/protocol/src packages/teloa/protocol/src
COPY packages/teloa/source-http/tsconfig*.json packages/teloa/source-http/
COPY packages/teloa/source-http/src packages/teloa/source-http/src
COPY packages/teloa/platform/tsconfig*.json packages/teloa/platform/
COPY packages/teloa/platform/src packages/teloa/platform/src
COPY packages/teloa/worker/tsconfig*.json packages/teloa/worker/
COPY packages/teloa/worker/src packages/teloa/worker/src
RUN pnpm --filter @teloa/worker... build && pnpm --filter @teloa/worker deploy --legacy --prod /opt/release \
 && chmod -R a+rX,go-w /opt/release

FROM ${NODE_IMAGE}
WORKDIR /opt/teloa/worker
COPY --from=build /opt/release ./
COPY LICENSE NOTICE THIRD_PARTY_NOTICES.md TRADEMARK.md /usr/share/doc/teloa/
COPY third-party-licenses/ /usr/share/doc/teloa/third-party-licenses/
USER node
RUN node --input-type=module -e "import '@teloa/platform/orchestration'; import {readFileSync} from 'node:fs'; JSON.parse(readFileSync('./package.json'))"
ENTRYPOINT ["node","/opt/teloa/worker/lib/server.js"]
