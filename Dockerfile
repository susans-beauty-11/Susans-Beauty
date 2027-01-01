# Stage 1: Build the React frontend in client/
FROM node:20-alpine AS client-builder
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci --legacy-peer-deps || npm install --legacy-peer-deps
COPY client/ ./
ENV GENERATE_SOURCEMAP=false
RUN npm run build

# Stage 2: Production Express server + compiled React static bundle
FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
COPY package*.json ./
RUN npm ci --omit=dev --legacy-peer-deps || npm install --omit=dev --legacy-peer-deps
COPY . .
COPY --from=client-builder /app/client/build ./client/build
EXPOSE 8080
CMD ["node", "server.js"]
