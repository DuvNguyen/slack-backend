import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { RefreshToken } from './entities/refresh-token.entity';
import { User } from './entities/user.entity';
import { RedisSessionService } from './redis-session.service';

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'postgres',
      url:
        process.env.IDENTITY_DATABASE_URL ??
        'postgresql://postgres:postgres@localhost:5433/identity_db',
      entities: [User, RefreshToken],
      synchronize: true,
    }),
    TypeOrmModule.forFeature([User, RefreshToken]),
  ],
  controllers: [AppController],
  providers: [AppService, RedisSessionService],
})
export class AppModule {}
