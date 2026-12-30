FROM oven/bun:1
WORKDIR /app

# Copy project files
COPY package.json ./
COPY *.ts ./
COPY public ./public

# Bun has no npm dependencies; ensure data/uploads exist at runtime (app also creates them)
RUN mkdir -p /app/data /app/uploads

ENV APEX_PORT=3000
EXPOSE 3000

CMD ["bun", "run", "server.ts"]
