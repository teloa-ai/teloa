FROM node:24-bookworm@sha256:6449e19d8184d84062525b6a7524def03146c2cb04a7f08b076680d0e8e4240a
RUN npm install --global pnpm@11.7.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig*.json ./
COPY LICENSE NOTICE THIRD_PARTY_NOTICES.md TRADEMARK.md ./
COPY third-party-licenses ./third-party-licenses
COPY packages ./packages
COPY scripts ./scripts
COPY examples/industry ./examples/industry
RUN pnpm install --frozen-lockfile && pnpm build && pnpm check:client
ENV TELOA_DEPLOYMENT=compose \
    TELOA_SOLARIS_HOME=/data/solaris \
    TELOA_RUNTIME_ROOT=/data/teloa \
    TELOA_WORKSPACE_ROOT=/data/teloa/workspace \
    TELOA_PORT=3100
RUN mkdir -p /data/solaris /data/teloa /data/secrets /data/credentials-secret && chown -R node:node /data && chmod 750 /data/secrets /data/credentials-secret
USER node
EXPOSE 8080
CMD ["node", "scripts/启动容器.mjs"]
