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
COPY packages/teloa/workbench/package.json packages/teloa/workbench/
COPY packages/teloa/workbench/patches packages/teloa/workbench/patches/
COPY deploy/community/isolate-build.cjs /opt/teloa-build/isolate-build.cjs
RUN node /opt/teloa-build/isolate-build.cjs && pnpm install --frozen-lockfile
COPY packages/teloa/sdk/ packages/teloa/sdk/
COPY packages/teloa/protocol/tsconfig*.json packages/teloa/protocol/
COPY packages/teloa/protocol/src packages/teloa/protocol/src
COPY packages/teloa/source-http/tsconfig*.json packages/teloa/source-http/
COPY packages/teloa/source-http/src packages/teloa/source-http/src
COPY packages/teloa/platform/tsconfig*.json packages/teloa/platform/
COPY packages/teloa/platform/src packages/teloa/platform/src
COPY packages/teloa/workbench/tsconfig*.json packages/teloa/workbench/
COPY packages/teloa/workbench/src packages/teloa/workbench/src
COPY packages/teloa/workbench/index.html packages/teloa/workbench/
COPY packages/teloa/workbench/public packages/teloa/workbench/public
COPY scripts/architecture/workbench.vite.mjs scripts/architecture/workbench-compression.mjs scripts/architecture/workbench-pdf.mjs scripts/architecture/workbench-spreadsheet.mjs scripts/architecture/workspace.mjs scripts/architecture/
RUN pnpm --config.verify-deps-before-run=false --filter @teloa/platform... --filter @teloa/workbench build \
 && pnpm --filter @teloa/platform deploy --legacy --prod /opt/release \
 && chmod -R a+rX,go-w /opt/release /src/packages/teloa/workbench/dist \
 && node -e "const fs=require('node:fs');for(const base of ['node_modules/.pnpm','/opt/release/node_modules/.pnpm']){if(fs.readdirSync(base).some(p=>p.startsWith('@deepseek-ai+')||p.startsWith('dsh-context@')))throw Error('DSH reached the platform build')}"

FROM ${NODE_IMAGE}
WORKDIR /opt/teloa/platform
COPY --from=build /opt/release ./
COPY --from=build /src/packages/teloa/workbench/dist /opt/teloa/workbench
COPY team-packages /opt/teloa/team-packages
RUN chmod -R a+rX,go-w /opt/teloa/team-packages \
 && mkdir -p /var/lib/teloa/platform /var/lib/teloa/pairings && chown node:node /var/lib/teloa/platform /var/lib/teloa/pairings
ENV TELOA_HOST=0.0.0.0 TELOA_WORKBENCH_DIR=/opt/teloa/workbench TELOA_PLATFORM_IDENTITY_FILE=/var/lib/teloa/platform/node-signing.key
ENV TELOA_TEAM_CATALOG_DIR=/opt/teloa/team-packages
COPY LICENSE NOTICE THIRD_PARTY_NOTICES.md TRADEMARK.md /usr/share/doc/teloa/
COPY third-party-licenses/ /usr/share/doc/teloa/third-party-licenses/
USER node
RUN node --input-type=module -e "import '@teloa/platform'; import {readFileSync} from 'node:fs'; JSON.parse(readFileSync('/opt/teloa/team-packages/index.json')); readFileSync('/opt/teloa/workbench/index.html')"
ENTRYPOINT ["node", "/opt/teloa/platform/lib/server.js"]
