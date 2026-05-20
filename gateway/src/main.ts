import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { createProxyMiddleware } from 'http-proxy-middleware';
import * as jwt from 'jsonwebtoken';

function parseAuthClaims(authHeader?: string): { userId: string; role?: string } | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.slice('Bearer '.length);
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET ?? 'dev-secret-change-me') as any;
    if (!payload?.sub) {
      return null;
    }
    return { userId: payload.sub, role: payload.role };
  } catch {
    return null;
  }
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors();

  const instance = app.getHttpAdapter().getInstance();

  instance.use((req: any, res: any, next: any) => {
    const isPublicIdentity = req.path.startsWith('/api/identity/public');
    if (isPublicIdentity) {
      return next();
    }

    if (req.path.startsWith('/api/identity/secure') || req.path.startsWith('/api/ws') || req.path.startsWith('/api/chat')) {
      const claims = parseAuthClaims(req.headers.authorization);
      if (!claims) {
        return res.status(401).json({ ok: false, message: 'Unauthorized' });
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
      target: 'http://localhost:3001',
      changeOrigin: true,
      pathRewrite: { '^/public': '/api/v1/auth', '^/secure': '/api/v1' },
    }),
  );

  instance.use(
    '/api/ws',
    createProxyMiddleware({
      target: 'http://localhost:3002',
      changeOrigin: true,
      pathRewrite: (path) => `/api/v1${path}`,
    }),
  );

  instance.use(
    '/api/chat',
    createProxyMiddleware({
      target: 'http://localhost:3003',
      changeOrigin: true,
      pathRewrite: (path) => `/api${path}`,
    }),
  );

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  Logger.log(`Gateway started successfully on http://localhost:${port}`, 'Bootstrap');
}
bootstrap();
