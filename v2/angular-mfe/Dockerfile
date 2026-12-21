# =============================================================================
# Multi-stage Dockerfile for Angular v2 Micro-Frontend Shell
# =============================================================================
# SYNTAX: Builds the Angular 19 production bundle in `node:22-alpine` and serves
# static files + `/api/*` reverse proxy to `bff-gateway:4000` via `nginx:alpine`.
# BUSINESS LOGIC: Zero CORS issues, ~20MB runtime image, instant page loads.
# =============================================================================

FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json angular.json tsconfig.json tsconfig.app.json ./
RUN npm install --no-audit --no-fund
COPY src ./src
COPY projects ./projects
RUN npm run build

FROM nginx:alpine AS runtime
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist/shell/browser /usr/share/nginx/html
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
