# The server version of Compare; see docs/docker.md.

# Runs on the machine that builds, whatever kind the image is for: npm then
# gets the packages for that kind. That way both kinds build at full speed.
FROM --platform=$BUILDPLATFORM node:24-alpine AS dependencies
ARG TARGETARCH
WORKDIR /app
COPY package.json package-lock.json ./
# Without Electron, which only the Windows app needs.
RUN npm ci --omit=dev --no-audit --no-fund --os=linux --libc=musl --cpu="$(echo "$TARGETARCH" | sed 's/^amd64$/x64/')"

FROM node:24-alpine
LABEL org.opencontainers.image.source="https://github.com/mikep49/compare" \
  org.opencontainers.image.description="Compare documents, spreadsheets, code and files side by side, in your browser" \
  org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
COPY server ./server
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --start-interval=1s \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT || 8080}/healthz`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server/server.js"]
