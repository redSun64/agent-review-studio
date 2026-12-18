FROM node:24-bookworm-slim AS frontend
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY src ./src
COPY index.html vite.config.js ./
RUN npm run build

FROM golang:1.25-bookworm AS backend
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
COPY builtin ./builtin
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /pi-cr .

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ripgrep ca-certificates && rm -rf /var/lib/apt/lists/* && npm install -g @earendil-works/pi-coding-agent@1.10.0 && npm cache clean --force
WORKDIR /app
COPY --from=backend /pi-cr /app/pi-cr
COPY --from=frontend /src/public ./public
COPY guard.mjs ./
RUN mkdir -p /app/data /app/pi-config && chown node:node /app/data
USER node
ENV HOST=0.0.0.0 PORT=3000 DATA_DIR=/app/data PI_AGENT_DIR=/app/pi-config
EXPOSE 3000
HEALTHCHECK --interval=20s --timeout=5s --start-period=10s CMD ["/app/pi-cr","healthcheck"]
ENTRYPOINT ["/app/pi-cr"]
