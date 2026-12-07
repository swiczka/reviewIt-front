FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Nginx bez roota: słucha na 8080, proces nie działa jako root
FROM nginxinc/nginx-unprivileged:stable-alpine
COPY --from=build /app/dist /usr/share/nginx/html
# Obraz przy starcie podstawia zmienne środowiskowe w *.template i zapisuje wynik do conf.d
COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
ENV USER_API_URL=http://auth-api:8080 \
    REVIEW_API_URL=http://review-api:8080
EXPOSE 8080
