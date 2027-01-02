# Build the Vite frontend with the committed Bun lockfile.
FROM oven/bun:1.3.14 AS web-build
WORKDIR /app/web
COPY web/package.json web/bun.lock ./
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile --cache-dir=/root/.bun/install/cache
COPY VERSION /app/VERSION
COPY CHANGELOG.md /app/CHANGELOG.md
COPY shared /app/shared
COPY web ./
RUN bun run build && cd dist \
    && find . -type f -exec sha256sum -- {} + > /app/web.sha256 \
    && mkdir /app/web-luts /app/web-images /app/web-bundle \
    && mv film-luts /app/web-luts/ && mv images /app/web-images/ \
    && mv assets index.html /app/web-bundle/

FROM oven/bun:1.3.14 AS server-deps
WORKDIR /app/server
COPY server/package.json server/bun.lock ./
RUN bun install --frozen-lockfile --production

FROM oven/bun:1.3.14
WORKDIR /app
RUN mkdir -p /data && chown bun:bun /app /data
COPY --from=server-deps --chown=bun:bun /app/server/node_modules /app/server/node_modules
COPY --chown=bun:bun shared /app/shared
COPY --chown=bun:bun server /app/server
COPY --chown=bun:bun VERSION /app/VERSION

# Keep these last five layers in sync with ops/deploy_release.py.
COPY --from=web-build --chown=bun:bun /app/web-luts /app/web
COPY --from=web-build --chown=bun:bun /app/web-images /app/web
COPY --from=web-build --chown=bun:bun /app/web/dist /app/web
COPY --from=web-build --chown=bun:bun /app/web-bundle /app/web
COPY --from=web-build --chown=bun:bun /app/web.sha256 /app/web.sha256

ARG APP_COMMIT=unknown
USER bun
ENV PORT=3000 DATA_DIR=/data WEB_ROOT=/app/web APP_COMMIT=${APP_COMMIT}
EXPOSE 3000
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD bun -e "const r=await fetch('http://127.0.0.1:3000/health');if(!r.ok)process.exit(1)"
CMD ["bun", "run", "/app/server/index.ts"]
