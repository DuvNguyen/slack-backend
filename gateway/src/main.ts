import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { createProxyMiddleware } from 'http-proxy-middleware';
import * as jwt from 'jsonwebtoken';
import type { Express, NextFunction, Request, Response } from 'express';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';

const identityTarget =
  process.env.IDENTITY_INTERNAL_URL ?? 'http://localhost:3001';
const workspaceTarget =
  process.env.WORKSPACE_INTERNAL_URL ?? 'http://localhost:3002';
const chatTarget = process.env.CHAT_INTERNAL_URL ?? 'http://localhost:3003';

interface AccessTokenPayload {
  sub?: string;
  role?: string;
}

function parseAuthClaims(
  authHeader?: string,
): { userId: string; role?: string; token: string } | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.slice('Bearer '.length);
  try {
    const payload = jwt.verify(
      token,
      process.env.JWT_SECRET ?? 'dev-secret-change-me',
    ) as AccessTokenPayload;
    if (!payload?.sub) {
      return null;
    }
    return { userId: payload.sub, role: payload.role, token };
  } catch {
    return null;
  }
}

async function validateAccessTokenViaIdentity(token: string) {
  const res = await fetch(
    `${identityTarget}/api/v1/auth/validate-access-token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: token }),
    },
  );
  return res.ok;
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors();

  const instance = app.getHttpAdapter().getInstance() as unknown as Express;

  instance.use(async (req: Request, res: Response, next: NextFunction) => {
    const isPublicIdentity =
      req.path.startsWith('/api/identity/public') ||
      req.path.startsWith('/api/identity/auth');
    const isPublicWorkspaceInvitation =
      req.method === 'GET' &&
      req.path.startsWith('/api/ws/invitations/public/');
    if (isPublicIdentity) {
      return next();
    }
    if (isPublicWorkspaceInvitation) {
      return next();
    }

    if (
      req.path.startsWith('/api/identity/secure') ||
      req.path.startsWith('/api/ws') ||
      req.path.startsWith('/api/chat')
    ) {
      const claims = parseAuthClaims(req.headers.authorization);
      if (!claims) {
        return res.status(401).json({ ok: false, message: 'Unauthorized' });
      }

      const validSession = await validateAccessTokenViaIdentity(claims.token);
      if (!validSession) {
        return res
          .status(401)
          .json({ ok: false, message: 'Session invalid or expired' });
      }

      req.headers['x-user-id'] = claims.userId;
      if (claims.role) {
        req.headers['x-user-role'] = claims.role;
      }
    }

    return next();
  });

  instance.use(
    '/api/identity',
    createProxyMiddleware({
      target: identityTarget,
      changeOrigin: true,
      pathRewrite: {
        '^/public': '/api/v1/auth',
        '^/secure': '/api/v1',
        '^/auth': '/api/v1/auth',
      },
    }),
  );

  instance.use(
    '/api/ws',
    createProxyMiddleware({
      target: workspaceTarget,
      changeOrigin: true,
      pathRewrite: (path) => `/api/v1${path}`,
    }),
  );

  instance.use(
    '/api/chat',
    createProxyMiddleware({
      target: chatTarget,
      changeOrigin: true,
      pathRewrite: (path) => `/api${path}`,
    }),
  );

  // WebSocket proxy — forward Socket.IO connections to Chat Service
  instance.use(
    '/socket.io',
    createProxyMiddleware({
      target: chatTarget,
      changeOrigin: true,
      ws: true,
    }),
  );

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);

  // Upgrade HTTP server to handle WebSocket connections
  const httpServer = app.getHttpServer() as unknown as Server;
  const wsProxy = createProxyMiddleware({
    target: chatTarget,
    changeOrigin: true,
    ws: true,
  });
  httpServer.on(
    'upgrade',
    (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      if (req.url?.startsWith('/socket.io')) {
        (
          wsProxy as unknown as {
            upgrade: (
              req: IncomingMessage,
              socket: Duplex,
              head: Buffer,
            ) => void;
          }
        ).upgrade(req, socket, head);
      }
    },
  );

  Logger.log(
    `Gateway started successfully on http://localhost:${port}`,
    'Bootstrap',
  );
  Logger.log(
    'WebSocket proxy active — /socket.io → Chat Service (3003)',
    'Bootstrap',
  );
}
void bootstrap();
