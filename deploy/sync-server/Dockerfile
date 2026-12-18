FROM node:22-alpine
WORKDIR /app
COPY state-store.mjs server.mjs sync-v1.mjs sync-blobs.mjs ./
ENV PORT=4318
ENV DATA_DIR=/data
VOLUME ["/data"]
EXPOSE 4318
CMD ["node", "server.mjs"]
