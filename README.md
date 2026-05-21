# Backend README

This backend is a NestJS microservice setup for a Slack-like chat app. It is designed to run either with Docker Compose from the repository root or manually service by service.

## Services

- Gateway service: `backend/gateway`, port `3000`
- Identity service: `backend/identity`, port `3001`
- Workspace service: `backend/workspace`, port `3002`
- Chat service: `backend/chat`, port `3003`

## Infrastructure

The backend uses these infrastructure services:

- PostgreSQL for identity data: host port `5433`, database `identity_db`
- PostgreSQL for workspace data: host port `5434`, database `workspace_db`
- PostgreSQL for chat data: host port `5435`, database `chat_db`
- Redis for sessions and Socket.IO pub/sub: host port `6379`
- Kafka for async chat message persistence: host port `9092`

## Run everything with Docker

From the repository root:

```bash
docker compose up --build
```

This starts the frontend, all backend services, all PostgreSQL databases, Redis, and Kafka.

After startup:

- Frontend: `http://localhost:3005`
- Gateway API: `http://localhost:3000`
- Identity internal service: `http://localhost:3001`
- Workspace internal service: `http://localhost:3002`
- Chat internal service: `http://localhost:3003`

The frontend should call the gateway only. Browser API traffic goes to `http://localhost:3000`.

## Stop Docker services

```bash
docker compose down
```

To also remove database volumes:

```bash
docker compose down -v
```

## Docker environment variables

The root `docker-compose.yml` provides working defaults for local development.

Common variables you may override in a root `.env` file:

```bash
JWT_SECRET=dev-secret-change-me
FRONTEND_BASE_URL=http://localhost:3005
NEXT_PUBLIC_API_BASE_URL=http://localhost:3000
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=http://localhost:3000/api/identity/auth/google/callback
RESEND_API_KEY=
INVITE_FROM_EMAIL=
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
```

Do not commit real provider secrets to GitHub. Keep real values in an untracked `.env` file.

## Manual local development

Start infrastructure only from the repository root:

```bash
docker compose up -d postgres-identity postgres-workspace postgres-chat redis kafka
```

Copy service env examples:

```bash
cp backend/identity/.env.example backend/identity/.env
cp backend/workspace/.env.example backend/workspace/.env
cp backend/chat/.env.example backend/chat/.env
cp backend/gateway/.env.example backend/gateway/.env
```

Install dependencies for each service:

```bash
cd backend/identity && npm install
cd ../workspace && npm install
cd ../chat && npm install
cd ../gateway && npm install
```

Run the four backend services in separate terminals:

```bash
cd backend/identity && npm run start:dev
cd backend/workspace && npm run start:dev
cd backend/chat && npm run start:dev
cd backend/gateway && npm run start:dev
```

The helper script can also start infrastructure and all backend services:

```bash
cd backend
./start.sh
```

## API gateway routes

All browser-facing backend requests should go through the gateway on port `3000`.

- Identity public auth: `/api/identity/public/*`
- Identity secure routes: `/api/identity/secure/*`
- Google auth callback: `/api/identity/auth/*`
- Workspace routes: `/api/ws/*`
- Chat routes: `/api/chat/*`
- Socket.IO: `/socket.io`

The gateway validates JWT access tokens for protected routes and forwards `x-user-id` to internal services.

## Build and lint

Run these inside each backend service directory:

```bash
npm run lint
npm run build
```

For example:

```bash
cd backend/chat
npm run lint
npm run build
```

## Notes for Docker on another machine

Docker Compose builds every app service from source:

- `backend/identity/Dockerfile`
- `backend/workspace/Dockerfile`
- `backend/chat/Dockerfile`
- `backend/gateway/Dockerfile`
- `frontend/Dockerfile`

No local Node.js install is required for Docker-only usage. Docker Desktop or Docker Engine with Compose support is enough.

PostgreSQL schemas are synchronized by TypeORM on service startup. This is convenient for local development. For production, replace `synchronize: true` with migrations before deploying.
