ARG NODE_IMAGE=node:24-bookworm@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496
FROM ${NODE_IMAGE} AS build
WORKDIR /src
RUN npm install --global pnpm@11.7.0 --no-audit --no-fund
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/teloa/protocol/package.json packages/teloa/protocol/
COPY packages/teloa/node/package.json packages/teloa/node/
COPY packages/teloa/node-dsh-adapter/package.json packages/teloa/node-dsh-adapter/
RUN pnpm install --frozen-lockfile
COPY packages/teloa/protocol packages/teloa/protocol
COPY packages/teloa/node packages/teloa/node
COPY packages/teloa/node-dsh-adapter packages/teloa/node-dsh-adapter
RUN pnpm --filter @teloa/node... build && pnpm --filter @teloa/node deploy --legacy --prod /opt/release

FROM ${NODE_IMAGE}
WORKDIR /opt/teloa/node
COPY --from=build /opt/release ./
RUN mkdir -p /var/lib/teloa/node /var/lib/teloa/enrollment /work && chown node:node /var/lib/teloa/node /var/lib/teloa/enrollment /work
ENV TELOA_NODE_DATABASE=/var/lib/teloa/node/journal.sqlite TELOA_DSH_HOME=/var/lib/teloa/node/dsh TELOA_NODE_WORKSPACE=/work
USER node
ENTRYPOINT ["node", "/opt/teloa/node/lib/cli.js"]
