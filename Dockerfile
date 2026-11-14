FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js knowledge.js weakness.js accounts.js corrections.js weekly.js phone.js ./
COPY public ./public
RUN mkdir -p /app/data && chown node:node /app/data
USER node
CMD ["node", "server.js"]
