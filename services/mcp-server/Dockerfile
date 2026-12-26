FROM node:22-alpine
WORKDIR /app
COPY package.json tsconfig.json ./
RUN npm install --no-audit --no-fund
COPY src ./src
RUN npm run build
EXPOSE 4010
CMD ["node", "dist/index.js"]
