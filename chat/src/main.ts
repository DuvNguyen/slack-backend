import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors();
  const port = Number(process.env.PORT ?? 3003);
  await app.listen(port);

  const cloudinaryReady = Boolean(
    process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET,
  );

  Logger.log(`Chat service started successfully on http://localhost:${port}`, 'Bootstrap');
  Logger.log(`Cloudinary env loaded: ${cloudinaryReady ? 'YES' : 'NO'}`, 'Bootstrap');
}
bootstrap();
