FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
# npm ignores a failed download of an optional native package. Loading Vite here makes that fail now,
# instead of caching a broken layer.
RUN npm ci --no-audit --no-fund && npx vite --version
COPY tsconfig.base.json ./
COPY shared shared
COPY web web
RUN npm run build --workspace web

FROM nginx:1.29-alpine
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/web/dist /usr/share/nginx/html
