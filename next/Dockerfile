# syntax=docker/dockerfile:1

# The new Trail's image, built from the checked-out ref by the deployment platform
# (.launchway/compose.yaml). The build context is the repository root: the dashboard's sources lie
# beside next/. Node 26 runs the TypeScript of the deployment file itself; the workspace packages
# are compiled first, since their published entry points are the compiled files.
# The dashboard's build: its own packages only (the web app and the contracts), then the service
# worker written from what the build laid out. No API is built here.
FROM node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS web
WORKDIR /repo
# npm needs every workspace's manifest to check its lockfile, even for two of them.
COPY package.json package-lock.json .npmrc ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
RUN npm ci --workspace @trail/web --workspace @trail/contracts --ignore-scripts --no-audit --no-fund
COPY tsconfig.base.json vitest.shared.ts ./
COPY scripts/serviceWorker.mjs scripts/
COPY packages/contracts packages/contracts
COPY apps/web apps/web
# NODE_ENV is forced: a development value from the shell would build a development React.
RUN NODE_ENV=production npm run build --workspace @trail/web \
    && node --input-type=module -e "import { writeServiceWorker } from './scripts/serviceWorker.mjs'; await writeServiceWorker('apps/web/dist')"

FROM node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5

ENV NODE_ENV=production \
    PORT=3000 \
    KEELWERK_HOST=0.0.0.0 \
    KEELWERK_LEDGER=/var/lib/keelwerk/ledger/ledger.log \
    WEB_DIST_DIR=/app/web
WORKDIR /app

RUN npm install --global pnpm@12.23.0

# Manifests first, so the install layer stays cached until one of them changes.
COPY next/package.json next/pnpm-workspace.yaml next/pnpm-lock.yaml next/.npmrc ./
COPY next/apps/trail/package.json apps/trail/
COPY next/modules/devices/package.json modules/devices/
COPY next/modules/people/package.json modules/people/
COPY next/modules/processing/package.json modules/processing/
COPY next/modules/tracks/package.json modules/tracks/
COPY next/modules/web/package.json modules/web/
COPY next/packages/pipeline/package.json packages/pipeline/
# The development dependencies stay: the CLI that starts the process and the compiler are among them.
RUN pnpm install --frozen-lockfile --prod=false

COPY next/ .
# The dashboard's files, listed by the web module at the start.
COPY --from=web /repo/apps/web/dist /app/web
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
