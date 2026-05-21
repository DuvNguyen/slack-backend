import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { RedisIoAdapter } from './events/redis-io.adapter';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors();

  // Set up Redis-backed Socket.IO adapter
  const redisIoAdapter = new RedisIoAdapter(app);
  try {
    await redisIoAdapter.connectToRedis();
    app.useWebSocketAdapter(redisIoAdapter);
    Logger.log('Redis Socket.IO adapter connected', 'Bootstrap');
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    Logger.warn(
      `Redis adapter failed — WebSocket will work in single-node mode: ${msg}`,
      'Bootstrap',
    );
  }

  const port = Number(process.env.PORT ?? 3003);
  await app.listen(port);

  const cloudinaryReady = Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET,
  );

  Logger.log(
    `Chat service started successfully on http://localhost:${port}`,
    'Bootstrap',
  );
  Logger.log(
    `Cloudinary env loaded: ${cloudinaryReady ? 'YES' : 'NO'}`,
    'Bootstrap',
  );
  Logger.log('WebSocket server ready for connections', 'Bootstrap');
}
void bootstrap();
