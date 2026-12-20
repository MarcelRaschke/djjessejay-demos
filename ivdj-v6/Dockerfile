# SPDX-License-Identifier: MIT
FROM node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
WORKDIR /app
COPY services/package.json services/package-lock.json ./services/
RUN npm ci --prefix services --omit=dev --no-audit --no-fund && npm cache clean --force
COPY services/server.mjs services/accounts.mjs ./services/
COPY index.html service-client.js service-sync.mjs services-panel.mjs stem-engine.js ./
COPY assets/ ./assets/
COPY media/*.mjs ./media/
COPY privacy/data.mjs ./privacy/
ENV NODE_ENV=production
ENV IVDJ_BIND=0.0.0.0
USER node
EXPOSE 8080
CMD ["node", "services/server.mjs"]
