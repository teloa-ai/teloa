ARG NODE_IMAGE=node:24-bookworm@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496
FROM ${NODE_IMAGE} AS build
WORKDIR /src
RUN npm install --global pnpm@11.7.0 --no-audit --no-fund
RUN npm install --prefix /opt/teloa-build yaml@2.9.0 --no-audit --no-fund
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/teloa/protocol/package.json packages/teloa/protocol/
COPY packages/teloa/tool-executor/package.json packages/teloa/tool-executor/
COPY deploy/community/isolate-build.cjs /opt/teloa-build/isolate-build.cjs
RUN node /opt/teloa-build/isolate-build.cjs && pnpm install --frozen-lockfile
COPY packages/teloa/protocol/tsconfig*.json packages/teloa/protocol/
COPY packages/teloa/protocol/src packages/teloa/protocol/src
COPY packages/teloa/tool-executor/tsconfig*.json packages/teloa/tool-executor/
COPY packages/teloa/tool-executor/src packages/teloa/tool-executor/src
RUN pnpm --filter @teloa/tool-executor... build && pnpm --filter @teloa/tool-executor deploy --legacy --prod /opt/release \
 && chmod -R a+rX,go-w /opt/release

FROM ${NODE_IMAGE}
WORKDIR /opt/teloa/tool-executor
COPY --from=build /opt/release ./
RUN mkdir -p /var/lib/teloa/executor /run/teloa/executor \
 && chown node:node /var/lib/teloa/executor /run/teloa/executor \
 && chmod 0700 /var/lib/teloa/executor && chmod 0750 /run/teloa/executor
COPY LICENSE NOTICE THIRD_PARTY_NOTICES.md TRADEMARK.md /usr/share/doc/teloa/
COPY third-party-licenses/ /usr/share/doc/teloa/third-party-licenses/
USER node
ENTRYPOINT ["node","/opt/teloa/tool-executor/lib/server.js"]
