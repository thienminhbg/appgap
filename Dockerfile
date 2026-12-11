FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production DATABASE_PATH=/data/gap.sqlite PORT=3000
RUN install -d -o node -g node /data
COPY server.mjs .
COPY public/ ./public/
USER node
EXPOSE 3000
CMD ["node", "server.mjs"]
