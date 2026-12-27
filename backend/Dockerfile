FROM node:22-slim AS builder
WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY backend ./backend
COPY sqlite ./sqlite
RUN npm run build:backend

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/backend/dist ./backend/dist
COPY sqlite/seed ./sqlite/seed

RUN mkdir -p /app/sqlite
EXPOSE 3000

CMD ["node", "backend/dist/backend/src/index.js"]

