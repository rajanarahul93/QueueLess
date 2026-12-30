FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --omit=dev --workspace server --workspace shared --no-audit --no-fund && npm cache clean --force
COPY shared shared
COPY server server
USER node
EXPOSE 4000
# Node 24 runs TypeScript directly by stripping types, so there is no server build step.
CMD ["node", "server/src/main.ts"]
