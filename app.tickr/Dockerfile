FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# The browser uses this address, so it is fixed when the app is built.
ARG NEXT_PUBLIC_API_URL=http://localhost:4100
RUN npm run build
USER node
EXPOSE 3400
CMD ["npm", "start"]
