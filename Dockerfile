# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json .npmrc ./
RUN npm ci --no-audit --no-fund
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=build /src/.next/standalone ./
COPY sample ./sample
COPY docker/corpus docker/entrypoint /usr/local/bin/
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 SITE_DIR=/site HOSTNAME=0.0.0.0 PORT=3000
# Everything that belongs to one site is in this folder. The app itself is never written to.
WORKDIR /site
VOLUME /site
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["entrypoint"]
CMD ["corpus", "start"]
