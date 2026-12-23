FROM node:22-trixie-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web ./
COPY shared ../shared
RUN npm run build

FROM node:22-trixie-slim AS base
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY shared ./shared
COPY src ./src

FROM base AS converter
# Fonts: Liberation replaces Arial, Times New Roman and Courier New; Carlito replaces Calibri;
# Loma covers Thai.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    libreoffice-writer-nogui fonts-liberation fonts-crosextra-carlito fonts-tlwg-loma-otf \
  && rm -rf /var/lib/apt/lists/*
COPY docker/fonts.conf /etc/fonts/local.conf
USER node
EXPOSE 3001
CMD ["node", "src/server.mjs", "converter"]

FROM base AS api
ENV DOCGEN_DATA_DIR=/data
# The volume for uploads takes over this folder's owner.
RUN mkdir /data && chown node:node /data
COPY templates ./templates
COPY --from=web /app/web/dist ./web/dist
USER node
EXPOSE 3000
CMD ["node", "src/server.mjs"]
