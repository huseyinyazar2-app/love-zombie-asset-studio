FROM node:22-alpine

RUN apk add --no-cache su-exec curl

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/data
ENV MAX_FILE_BYTES=104857600
ENV MAX_TOTAL_BYTES=5368709120
ENV NODE_OPTIONS="--max-old-space-size=64"

COPY package.json server.js glb-analyzer.js ./
COPY public ./public

RUN mkdir -p /data/files /data/tmp && chown -R node:node /app /data

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["sh", "-c", "mkdir -p \"$DATA_DIR/files\" \"$DATA_DIR/tmp\" && chown -R node:node \"$DATA_DIR\" && exec su-exec node node server.js"]
