# Бот GusVoice в контейнере. Сборка из каталога examples/bots (контекст — этот каталог):
#   docker build -f docker/Dockerfile --build-arg BOT_FILE=echo.ts -t my-gusvoice-bot .
#   docker run -d --name my-gusvoice-bot --restart unless-stopped --env-file ./bot.env my-gusvoice-bot
# Токен передаётся ТОЛЬКО окружением (--env-file / secrets), в образ не запекается.
# Положите gusvoice-bot-0.3.0.tgz в контекст сборки.
# Для --build-arg BOT_FILE=music.ts также положите gusvoice-bot-voice-0.3.0.tgz.
# Образ Debian поддерживает нативный модуль голоса; ffmpeg ставится при сборке music.ts.
FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530

WORKDIR /app
ARG BOT_FILE=echo.ts
COPY gusvoice-bot*.tgz ./
RUN set -eu; \
    set -- ./gusvoice-bot-0.3.0.tgz tsx@4.22.4; \
    if [ "$BOT_FILE" = music.ts ]; then \
        apt-get update; \
        apt-get install -y --no-install-recommends ffmpeg; \
        rm -rf /var/lib/apt/lists/*; \
        set -- "$@" ./gusvoice-bot-voice-0.3.0.tgz; \
    fi; \
    npm init -y >/dev/null; \
    npm pkg set type=module; \
    npm install --omit=dev --no-audit --no-fund "$@"

COPY ${BOT_FILE} ./bot.ts

# Не root.
USER node
# Образ собран без токена и без секретов: всё берётся из окружения контейнера.
CMD ["node_modules/.bin/tsx", "bot.ts"]
