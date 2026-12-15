# ---- Build stage ----
FROM node:20-alpine AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ---- Production stage ----
FROM node:20-alpine AS runner
WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist

ENV NODE_ENV=production
ENV PORT=8080
ENV TRANSPORT=http
# Cloud Run assigns a dynamic Host header, so allow it by default in the
# container. Override with comma-separated hostnames for stricter deployments.
ENV MCP_ALLOWED_HOSTS=*
ENV MCP_ALLOWED_ORIGINS=*

EXPOSE 8080

CMD ["node", "dist/index.js"]
