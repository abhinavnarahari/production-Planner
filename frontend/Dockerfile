FROM node:20-slim

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .
ARG BUILD_MODE=production
RUN npx vite build --mode $BUILD_MODE

ENV PORT=8080
EXPOSE 8080

CMD ["node", "server.js"]
