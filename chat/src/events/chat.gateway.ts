import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import * as jwt from 'jsonwebtoken';
import {
  KafkaProducerService,
  ChatMessageEvent,
} from './kafka-producer.service';
import { randomUUID } from 'crypto';

interface JwtPayload {
  sub: string;
  email: string;
  role: string;
  type: string;
}

interface SendMessageBody {
  channelId?: string;
  conversationId?: string;
  content: string;
}

interface JoinRoomBody {
  channelId?: string;
  conversationId?: string;
}

interface TypingBody {
  channelId?: string;
  conversationId?: string;
  isTyping: boolean;
}

@WebSocketGateway({
  cors: { origin: '*', credentials: true },
  transports: ['websocket', 'polling'],
})
export class ChatWebSocketGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server!: Server;

  private readonly jwtSecret = process.env.JWT_SECRET ?? 'dev-secret-change-me';

  constructor(private readonly kafkaProducer: KafkaProducerService) {}

  handleConnection(client: Socket): void {
    try {
      const token =
        (client.handshake.auth as Record<string, unknown>)?.token ??
        client.handshake.query?.token;

      if (typeof token !== 'string' || !token) {
        client.disconnect(true);
        return;
      }

      const payload = jwt.verify(token, this.jwtSecret) as JwtPayload;
      if (!payload?.sub) {
        client.disconnect(true);
        return;
      }

      // Attach userId to socket data for later use
      (client.data as Record<string, unknown>).userId = payload.sub;

      console.log(`[WS] User ${payload.sub} connected (socket ${client.id})`);
    } catch {
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket): void {
    const userId = (client.data as Record<string, unknown>)?.userId;
    if (typeof userId === 'string') {
      console.log(`[WS] User ${userId} disconnected (socket ${client.id})`);
    }
  }

  @SubscribeMessage('joinChannel')
  handleJoinChannel(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: JoinRoomBody,
  ): void {
    if (body.channelId) {
      void client.join(`channel:${body.channelId}`);
    }
  }

  @SubscribeMessage('joinConversation')
  handleJoinConversation(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: JoinRoomBody,
  ): void {
    if (body.conversationId) {
      void client.join(`conv:${body.conversationId}`);
    }
  }

  @SubscribeMessage('leaveChannel')
  handleLeaveChannel(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: JoinRoomBody,
  ): void {
    if (body.channelId) {
      void client.leave(`channel:${body.channelId}`);
    }
  }

  @SubscribeMessage('leaveConversation')
  handleLeaveConversation(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: JoinRoomBody,
  ): void {
    if (body.conversationId) {
      void client.leave(`conv:${body.conversationId}`);
    }
  }

  @SubscribeMessage('sendMessage')
  handleSendMessage(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: SendMessageBody,
  ): { ok: boolean; message?: Record<string, unknown> } {
    const userId = (client.data as Record<string, unknown>)?.userId;
    if (typeof userId !== 'string') {
      return { ok: false };
    }

    if (!body.content?.trim()) {
      return { ok: false };
    }

    if (!body.channelId && !body.conversationId) {
      return { ok: false };
    }

    const messageId = randomUUID();
    const timestamp = new Date().toISOString();

    const messagePayload = {
      id: messageId,
      channel_id: body.channelId ?? null,
      conversation_id: body.conversationId ?? null,
      user_id: userId,
      content: body.content.trim(),
      created_at: timestamp,
    };

    // 1. Broadcast to room via Redis Pub/Sub (real-time delivery)
    const room = body.channelId
      ? `channel:${body.channelId}`
      : `conv:${body.conversationId}`;

    // Broadcast to everyone in the room INCLUDING the sender
    this.server.to(room).emit('newMessage', messagePayload);

    // 2. Publish to Kafka for async DB persistence
    const kafkaEvent: ChatMessageEvent = {
      id: messageId,
      channelId: body.channelId ?? null,
      conversationId: body.conversationId ?? null,
      userId,
      content: body.content.trim(),
      messageType: 'TEXT',
      timestamp,
    };

    // Fire-and-forget — don't await Kafka to keep latency low
    this.kafkaProducer.publishChatMessage(kafkaEvent).catch((err: unknown) => {
      const errMsg = err instanceof Error ? err.message : String(err);
      console.error('[WS] Kafka publish failed:', errMsg);
    });

    return { ok: true, message: messagePayload };
  }

  @SubscribeMessage('typing')
  handleTyping(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: TypingBody,
  ): void {
    const userId = (client.data as Record<string, unknown>)?.userId;
    if (typeof userId !== 'string') return;

    const room = body.channelId
      ? `channel:${body.channelId}`
      : body.conversationId
        ? `conv:${body.conversationId}`
        : null;

    if (!room) return;

    // Broadcast typing event to others in the room (exclude sender)
    client.to(room).emit('typing', {
      userId,
      channelId: body.channelId ?? null,
      conversationId: body.conversationId ?? null,
      isTyping: body.isTyping,
    });
  }
}
