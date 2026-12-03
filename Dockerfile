FROM node:22.22.0-slim
WORKDIR /app
ENV NODE_ENV=production APP_NUVEM=1 APP_DADOS=/data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . ./
EXPOSE 3000
CMD ["node", "server.js"]
