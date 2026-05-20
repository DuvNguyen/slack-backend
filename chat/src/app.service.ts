import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { DirectConversationMember } from './entities/direct-conversation-member.entity';
import { DirectConversation } from './entities/direct-conversation.entity';
import { Message, MessageType } from './entities/message.entity';

@Injectable()
export class AppService {
  constructor(
    @InjectRepository(Message) private readonly messageRepo: Repository<Message>,
    @InjectRepository(DirectConversation) private readonly conversationRepo: Repository<DirectConversation>,
    @InjectRepository(DirectConversationMember)
    private readonly conversationMemberRepo: Repository<DirectConversationMember>,
  ) {}

  private requireUser(userId?: string) {
    if (!userId) throw new UnauthorizedException('Missing x-user-id');
    return userId;
  }

  async openDirectConversation(userId: string | undefined, workspaceId: string, peerUserId: string) {
    const uid = this.requireUser(userId);
    const mine = await this.conversationMemberRepo
      .createQueryBuilder('member')
      .innerJoin('member.conversation', 'conv')
      .where('conv.workspace_id = :workspaceId', { workspaceId })
      .andWhere('member.user_id = :uid', { uid })
      .getMany();

    for (const row of mine) {
      const members = await this.conversationMemberRepo.find({ where: { conversationId: row.conversationId } });
      const ids = new Set(members.map((m) => m.userId));
      if (ids.has(uid) && ids.has(peerUserId) && ids.size === 2) {
        return { ok: true, conversation: { id: row.conversationId, workspace_id: workspaceId } };
      }
    }

    const conv = await this.conversationRepo.save(
      this.conversationRepo.create({ workspaceId, createdBy: uid }),
    );
    await this.conversationMemberRepo.save([
      this.conversationMemberRepo.create({ conversationId: conv.id, userId: uid }),
      this.conversationMemberRepo.create({ conversationId: conv.id, userId: peerUserId }),
    ]);

    return { ok: true, conversation: { id: conv.id, workspace_id: conv.workspaceId } };
  }

  async listDirectConversations(userId: string | undefined, workspaceId: string) {
    const uid = this.requireUser(userId);
    const mine = await this.conversationMemberRepo
      .createQueryBuilder('member')
      .innerJoinAndSelect('member.conversation', 'conv')
      .where('member.user_id = :uid', { uid })
      .andWhere('conv.workspace_id = :workspaceId', { workspaceId })
      .orderBy('member.created_at', 'ASC')
      .getMany();

    const items = [] as Array<{ id: string; workspace_id: string; peer_user_id: string | null }>;
    for (const item of mine) {
      const members = await this.conversationMemberRepo.find({ where: { conversationId: item.conversationId } });
      const peer = members.find((m) => m.userId !== uid);
      items.push({ id: item.conversationId, workspace_id: workspaceId, peer_user_id: peer?.userId ?? null });
    }

    return { ok: true, conversations: items };
  }

  async sendMessage(userId: string | undefined, channelId: string | undefined, conversationId: string | undefined, content: string) {
    const uid = this.requireUser(userId);
    if (!channelId && !conversationId) throw new UnauthorizedException('Missing target');

    const message = await this.messageRepo.save(
      this.messageRepo.create({
        channelId: channelId ?? null,
        conversationId: conversationId ?? null,
        userId: uid,
        content,
        messageType: MessageType.TEXT,
      }),
    );

    return {
      ok: true,
      message: {
        id: message.id,
        channel_id: message.channelId,
        conversation_id: message.conversationId,
        user_id: message.userId,
        content: message.content,
        created_at: message.createdAt,
      },
    };
  }

  async getMessages(userId: string | undefined, target: { channelId?: string; conversationId?: string }) {
    this.requireUser(userId);
    const where = target.channelId ? { channelId: target.channelId } : { conversationId: target.conversationId };
    const items = await this.messageRepo.find({ where, order: { createdAt: 'ASC' }, take: 200 });
    return {
      ok: true,
      messages: items.map((m) => ({
        id: m.id,
        channel_id: m.channelId,
        conversation_id: m.conversationId,
        user_id: m.userId,
        content: m.content,
        created_at: m.createdAt,
      })),
    };
  }
}
