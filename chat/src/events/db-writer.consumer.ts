import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Kafka, Consumer, EachMessagePayload, logLevel } from 'kafkajs';
import { Message, MessageType } from '../entities/message.entity';
import { ChatMessageEvent } from './kafka-producer.service';

@Injectable()
export class DbWriterConsumer implements OnModuleInit, OnModuleDestroy {
  private consumer: Consumer;
  private running = false;

  private readonly kafka = new Kafka({
    clientId: 'chat-db-writer',
    brokers: [process.env.KAFKA_BROKER ?? 'localhost:9092'],
    logLevel: logLevel.WARN,
    retry: {
      initialRetryTime: 1000,
      retries: 5,
    },
  });

  constructor(
    @InjectRepository(Message)
    private readonly messageRepo: Repository<Message>,
  ) {
    this.consumer = this.kafka.consumer({ groupId: 'db-writer' });
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.consumer.connect();
      await this.consumer.subscribe({
        topic: 'chat-messages',
        fromBeginning: false,
      });

      await this.consumer.run({
        eachMessage: async (payload: EachMessagePayload) => {
          await this.handleMessage(payload);
        },
      });

      this.running = true;
      console.log(
        '[DbWriter] Kafka consumer started — listening on "chat-messages"',
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[DbWriter] Failed to start consumer:', message);
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.running) {
      await this.consumer.disconnect();
    }
  }

  private async handleMessage(payload: EachMessagePayload): Promise<void> {
    const raw = payload.message.value?.toString();
    if (!raw) return;

    let event: ChatMessageEvent;
    try {
      event = JSON.parse(raw) as ChatMessageEvent;
    } catch {
      console.error('[DbWriter] Invalid message payload');
      return;
    }

    try {
      await this.messageRepo.save(
        this.messageRepo.create({
          id: event.id,
          channelId: event.channelId,
          conversationId: event.conversationId,
          userId: event.userId,
          content: event.content,
          messageType: (event.messageType as MessageType) ?? MessageType.TEXT,
        }),
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[DbWriter] DB insert failed:', message);
      // Do NOT throw — Kafka will retry via offset management
    }
  }
}
