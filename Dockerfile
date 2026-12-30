FROM node:22-slim AS data
RUN apt-get update && apt-get install -y --no-install-recommends unzip ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
# Stáhne aktuální české a slovenské adresy. Když selže nebo jich je podezřele málo, sestavení spadne a dál běží stará verze.
RUN node src/import.js cz && node src/check.js data/cz.db
RUN node src/import.js sk && node src/check.js data/sk.db

FROM node:22-slim
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
COPY --from=data /app/node_modules ./node_modules
COPY --from=data /app/data ./data
USER node
ENV NODE_ENV=production
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
