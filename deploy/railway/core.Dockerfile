# Core de Elephant Source para Railway (proyecto propio). Igual que ./Dockerfile, más las variables de
# compilación del cliente: VITE_LOCAL_AUTH activa el login propio (email y contraseña) en vez de OAuth.
# ============================================================
# Dockerfile — Skicenter Platform
# Build multi-stage: compila cliente Vite + servidor Node.js
# ============================================================

# ─── Etapa 1: Build ───────────────────────────────────────────
FROM node:22.23.4-alpine AS builder

WORKDIR /app

# Instalar pnpm (versión fijada = misma que el lockfile local)
RUN npm install -g pnpm@10.32.1

# Copiar manifiestos de dependencias y patches
COPY package.json pnpm-lock.yaml* ./
COPY patches ./patches

# Instalar dependencias (incluyendo devDependencies para el build)
RUN pnpm install --frozen-lockfile

# Copiar todo el código fuente
COPY . .

# Build del cliente Vite y del servidor TypeScript
# NODE_OPTIONS aumenta heap para compilar CRMDashboard (~900 kB chunk)
ARG VITE_LOCAL_AUTH=true
ENV VITE_LOCAL_AUTH=$VITE_LOCAL_AUTH
RUN NODE_OPTIONS="--max-old-space-size=4096" pnpm build
# Ruta F (precio público del catálogo de planes): segundo artefacto SOLO de este Core multiempresa; la imagen de Náyade (./Dockerfile) no lo construye.
# Inerte salvo PLAN_PRICE_ROUTE=on (ver server/dataSources/planPriceArtifact.ts).
RUN npx esbuild server/web/planPriceEntry.ts --platform=node --packages=external --bundle --format=esm --outfile=dist/planPrice.js

# ─── Etapa 2: Producción ──────────────────────────────────────
FROM node:22.23.4-alpine AS runner

WORKDIR /app

# Chromium + dependencias de sistema para puppeteer-core (generación de PDFs)
# chromium-browser queda en /usr/bin/chromium-browser (ruta ya declarada en pdfGenerator.ts)
RUN apk add --no-cache \
    chromium \
    nss \
    freetype \
    harfbuzz \
    ca-certificates \
    ttf-freefont \
    font-noto

# Copiar node_modules y artefactos del builder (evita reinstalar)
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/drizzle ./drizzle
COPY package.json ./

# Directorio para almacenamiento local de fallback
RUN mkdir -p /tmp/local-storage

EXPOSE 3000

ENV NODE_ENV=production

CMD ["node", "dist/index.js"]
