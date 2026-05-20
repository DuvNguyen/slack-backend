import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createHash } from 'crypto';
import { DirectConversationMember } from './entities/direct-conversation-member.entity';
import { DirectConversation } from './entities/direct-conversation.entity';
import { Message, MessageType } from './entities/message.entity';

type ProfilePatch = {
  name?: string;
  display_name?: string;
  status_text?: string;
  phone?: string;
};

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

  private identityBase() {
    return process.env.IDENTITY_INTERNAL_URL ?? 'http://localhost:3001';
  }

  private async patchIdentityUser(userId: string, body: Record<string, unknown>) {
    const res = await fetch(`${this.identityBase()}/api/v1/users/me`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'x-user-id': userId },
      body: JSON.stringify(body),
    });

    const data = (await res.json()) as { ok?: boolean; message?: string; user?: unknown };
    if (!res.ok) {
      throw new UnauthorizedException(data?.message ?? 'Failed to update profile');
    }
    return data;
  }

  async getMyProfile(userId: string | undefined) {
    const uid = this.requireUser(userId);
    const res = await fetch(`${this.identityBase()}/api/v1/users/me`, {
      method: 'GET',
      headers: { 'x-user-id': uid },
    });

    const data = (await res.json()) as { ok?: boolean; user?: unknown; message?: string };
    if (!res.ok) {
      throw new UnauthorizedException(data?.message ?? 'Failed to fetch profile');
    }

    return data;
  }

  async updateMyProfile(userId: string | undefined, input: ProfilePatch) {
    const uid = this.requireUser(userId);
    return this.patchIdentityUser(uid, input);
  }

  private cloudinarySignature(payload: string) {
    const secret = process.env.CLOUDINARY_API_SECRET ?? '';
    return createHash('sha1').update(`${payload}${secret}`).digest('hex');
  }

  private async uploadDataUrlToCloudinary(dataUrl: string, userId: string) {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;

    if (!cloudName || !apiKey || !apiSecret) {
      throw new UnauthorizedException('Cloudinary env is missing');
    }

    if (!dataUrl?.startsWith('data:')) {
      throw new UnauthorizedException('Invalid image payload');
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const publicId = `avatars/${userId}/${Date.now()}`;
    const paramsToSign = `folder=avatars&public_id=${publicId}&timestamp=${timestamp}`;
    const signature = this.cloudinarySignature(paramsToSign);

    const form = new FormData();
    form.append('file', dataUrl);
    form.append('folder', 'avatars');
    form.append('public_id', publicId);
    form.append('timestamp', String(timestamp));
    form.append('api_key', apiKey);
    form.append('signature', signature);

    const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
      method: 'POST',
      body: form,
    });

    const data = (await res.json()) as { secure_url?: string; public_id?: string; error?: { message?: string } };
    if (!res.ok || !data.secure_url || !data.public_id) {
      throw new UnauthorizedException(data?.error?.message ?? 'Avatar upload failed');
    }

    return { avatarUrl: data.secure_url, avatarPublicId: data.public_id };
  }

  async uploadMyAvatar(userId: string | undefined, dataUrl: string) {
    const uid = this.requireUser(userId);
    const uploaded = await this.uploadDataUrlToCloudinary(dataUrl, uid);
    const updated = await this.patchIdentityUser(uid, {
      avatar_url: uploaded.avatarUrl,
      avatar_public_id: uploaded.avatarPublicId,
    });
    return {
      ok: true,
      avatar_url: uploaded.avatarUrl,
      avatar_public_id: uploaded.avatarPublicId,
      user: updated.user,
    };
  }

  async openDirectConversation(userId: string | undefined, workspaceId: string, peerUserId: string) {
    const uid = this.requireUser(userId);
    const isSelf = peerUserId === uid;

    const mine = await this.conversationMemberRepo
      .createQueryBuilder('member')
      .innerJoin('member.conversation', 'conv')
      .where('conv.workspace_id = :workspaceId', { workspaceId })
      .andWhere('member.user_id = :uid', { uid })
      .getMany();

    for (const row of mine) {
      const members = await this.conversationMemberRepo.find({ where: { conversationId: row.conversationId } });
      const ids = new Set(members.map((m) => m.userId));

      if (isSelf) {
        if (ids.size === 1 && ids.has(uid)) {
          return { ok: true, conversation: { id: row.conversationId, workspace_id: workspaceId } };
        }
      } else if (ids.has(uid) && ids.has(peerUserId) && ids.size === 2) {
        return { ok: true, conversation: { id: row.conversationId, workspace_id: workspaceId } };
      }
    }

    const conv = await this.conversationRepo.save(this.conversationRepo.create({ workspaceId, createdBy: uid }));

    if (isSelf) {
      await this.conversationMemberRepo.save(this.conversationMemberRepo.create({ conversationId: conv.id, userId: uid }));
    } else {
      await this.conversationMemberRepo.save([
        this.conversationMemberRepo.create({ conversationId: conv.id, userId: uid }),
        this.conversationMemberRepo.create({ conversationId: conv.id, userId: peerUserId }),
      ]);
    }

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
      items.push({ id: item.conversationId, workspace_id: workspaceId, peer_user_id: peer?.userId ?? uid });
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
