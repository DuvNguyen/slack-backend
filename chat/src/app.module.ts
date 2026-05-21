import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DirectConversationMember } from './entities/direct-conversation-member.entity';
import { DirectConversation } from './entities/direct-conversation.entity';
import { Message } from './entities/message.entity';
import { MessageReaction } from './entities/message-reaction.entity';
import { ChatWebSocketGateway } from './events/chat.gateway';
import { KafkaProducerService } from './events/kafka-producer.service';
import { DbWriterConsumer } from './events/db-writer.consumer';

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'postgres',
      url:
        process.env.CHAT_DATABASE_URL ??
        'postgresql://postgres:postgres@localhost:5435/chat_db',
      entities: [
        Message,
        MessageReaction,
        DirectConversation,
        DirectConversationMember,
      ],
      synchronize: true,
    }),
    TypeOrmModule.forFeature([
      Message,
      MessageReaction,
      DirectConversation,
      DirectConversationMember,
    ]),
  ],
  controllers: [AppController],
  providers: [
    AppService,
    ChatWebSocketGateway,
    KafkaProducerService,
    DbWriterConsumer,
  ],
})
export class AppModule {}
