# syntax=docker/dockerfile:1

# The new Trail's image, built from the checked-out ref by the deployment platform
# (.launchway/compose.yaml; the build context is this directory). Node 26 runs the
# TypeScript of the deployment file itself; the workspace packages are compiled first,
# since their published entry points are the compiled files.
FROM node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5

ENV NODE_ENV=production \
    PORT=3000 \
    KEELWERK_HOST=0.0.0.0 \
    KEELWERK_LEDGER=/var/lib/keelwerk/ledger/ledger.log
WORKDIR /app

RUN npm install --global pnpm@12.23.0

# Manifests first, so the install layer stays cached until one of them changes.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml .npmrc ./
COPY apps/trail/package.json apps/trail/
COPY modules/devices/package.json modules/devices/
COPY modules/people/package.json modules/people/
COPY modules/tracks/package.json modules/tracks/
COPY modules/web/package.json modules/web/
# The development dependencies stay: the CLI that starts the process and the compiler are among them.
RUN pnpm install --frozen-lockfile --prod=false

COPY . .
# The app and the deployment file only: the tests are not part of the image (and need what it does not hold).
RUN pnpm exec tsc -b apps/trail .launchway

# The ledger's directory is the one place the process writes; the image's own files stay owned by root.
RUN mkdir -p /var/lib/keelwerk/ledger && chown 1000:1000 /var/lib/keelwerk/ledger
USER 1000:1000
EXPOSE 3000
STOPSIGNAL SIGTERM
# Liveness only: the host's own answer, which never touches the database.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/_keelwerk/health').then((answer) => process.exit(answer.ok ? 0 : 1), () => process.exit(1))"]
CMD ["./node_modules/.bin/keelwerk", "start", "--config", ".launchway/deployment.ts"]
