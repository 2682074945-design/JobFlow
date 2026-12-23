# JobFlow 2.0 服务端镜像（容器内监听 4173，由 docker-compose 仅映射到本机 127.0.0.1）
FROM node:20-alpine

ENV NODE_ENV=production \
    PORT=4173 \
    JOBFLOW_DATA_DIR=/app/data

WORKDIR /app

# 先安装生产依赖以利用构建缓存；无原生编译依赖，pdfjs-dist 使用 legacy 纯 JS 构建
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# 复制运行所需源码：API 服务端、共享模块与静态前端
COPY server ./server
COPY packages ./packages
COPY web ./web

# 数据目录：settings.json / 各 section JSON / backups
RUN mkdir -p /app/data
VOLUME ["/app/data"]

EXPOSE 4173

CMD ["node", "server/index.mjs"]
