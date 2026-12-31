FROM oven/bun:1
WORKDIR /app

# Copy project files
COPY package.json ./
COPY *.ts ./
COPY public ./public

# Persistent volume mounts at /app/data; the app creates data and uploads subfolders
RUN mkdir -p /app/data

ENV APEX_DATA_DIR=/app/data

ENV APEX_PORT=3000
USER root
EXPOSE 3000

CMD ["bun", "run", "server.ts"]
