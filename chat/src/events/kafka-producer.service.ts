import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Kafka, Producer, logLevel } from 'kafkajs';

export interface ChatMessageEvent {
  id: string;
  channelId: string | null;
  conversationId: string | null;
  userId: string;
  content: string;
  messageType: string;
  timestamp: string;
}

export interface TypingEvent {
  channelId: string | null;
  conversationId: string | null;
  userId: string;
  isTyping: boolean;
}

@Injectable()
export class KafkaProducerService implements OnModuleInit, OnModuleDestroy {
  private producer: Producer;
  private connected = false;

  private readonly kafka = new Kafka({
    clientId: 'chat-service',
    brokers: [process.env.KAFKA_BROKER ?? 'localhost:9092'],
    logLevel: logLevel.WARN,
    retry: {
      initialRetryTime: 1000,
      retries: 5,
    },
  });

  constructor() {
    this.producer = this.kafka.producer();
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.producer.connect();
      this.connected = true;
      console.log('[KafkaProducer] Connected to Kafka broker');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[KafkaProducer] Failed to connect:', message);
      // Don't crash the service — Kafka is optional for dev
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.connected) {
      await this.producer.disconnect();
    }
  }

  async publishChatMessage(event: ChatMessageEvent): Promise<void> {
    if (!this.connected) {
      console.warn('[KafkaProducer] Not connected, skipping message publish');
      return;
    }

    await this.producer.send({
      topic: 'chat-messages',
      messages: [
        {
          key: event.channelId ?? event.conversationId ?? event.userId,
          value: JSON.stringify(event),
        },
      ],
    });
  }
}
