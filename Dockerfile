FROM mcr.microsoft.com/playwright:v1.50.0-noble

WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared-core/package.json packages/shared-core/
COPY services/api-gateway/package.json services/api-gateway/
COPY services/dispatch-scheduler/package.json services/dispatch-scheduler/
COPY services/worker-naukri/package.json services/worker-naukri/
COPY services/worker-indeed/package.json services/worker-indeed/
COPY services/worker-global/package.json services/worker-global/

RUN npm install
RUN npx playwright install chrome || true

COPY . .
RUN npm run build

ENV NODE_ENV=production
EXPOSE 3001
