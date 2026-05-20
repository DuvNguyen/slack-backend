import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { ChannelMember, ChannelRole } from './entities/channel-member.entity';
import { Channel } from './entities/channel.entity';
import { WorkspaceMember, WorkspaceRole } from './entities/workspace-member.entity';
import { Workspace } from './entities/workspace.entity';

type IdentityUser = { id: string; username: string; name?: string | null; email?: string; avatar_url?: string | null };

@Injectable()
export class AppService {
  constructor(
    @InjectRepository(Workspace) private readonly workspaceRepo: Repository<Workspace>,
    @InjectRepository(WorkspaceMember) private readonly workspaceMemberRepo: Repository<WorkspaceMember>,
    @InjectRepository(Channel) private readonly channelRepo: Repository<Channel>,
    @InjectRepository(ChannelMember) private readonly channelMemberRepo: Repository<ChannelMember>,
  ) {}

  private requireUser(userId?: string) {
    if (!userId) throw new UnauthorizedException('Missing x-user-id');
    return userId;
  }

  private identityBase() {
    return process.env.IDENTITY_INTERNAL_URL ?? 'http://localhost:3001';
  }

  private async resolveUsersByUsername(userId: string, usernames: string[]) {
    const res = await fetch(`${this.identityBase()}/api/v1/users/by-usernames`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': userId },
      body: JSON.stringify({ usernames }),
    });
    if (!res.ok) return [] as IdentityUser[];
    const data = (await res.json()) as { users?: IdentityUser[] };
    return data.users ?? [];
  }

  private async resolveUsersByIds(userId: string, userIds: string[]) {
    const res = await fetch(`${this.identityBase()}/api/v1/users/by-ids`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': userId },
      body: JSON.stringify({ user_ids: userIds }),
    });
    if (!res.ok) return [] as IdentityUser[];
    const data = (await res.json()) as { users?: IdentityUser[] };
    return data.users ?? [];
  }

  private async ensureWorkspaceMember(uid: string, workspaceId: string) {
    const member = await this.workspaceMemberRepo.findOne({ where: { workspaceId, userId: uid } });
    if (!member) throw new ForbiddenException('You are not a workspace member');
    return member;
  }

  async createWorkspace(userId: string | undefined, name: string) {
    const uid = this.requireUser(userId);
    const workspace = await this.workspaceRepo.save(this.workspaceRepo.create({ name, ownerId: uid }));

    await this.workspaceMemberRepo.save(
      this.workspaceMemberRepo.create({ workspaceId: workspace.id, userId: uid, role: WorkspaceRole.OWNER }),
    );

    const channel = await this.channelRepo.save(
      this.channelRepo.create({ workspaceId: workspace.id, name: 'general', isPrivate: false, createdBy: uid }),
    );

    await this.channelMemberRepo.save(
      this.channelMemberRepo.create({ channelId: channel.id, userId: uid, role: ChannelRole.OWNER }),
    );

    return {
      ok: true,
      workspace: { id: workspace.id, name: workspace.name, owner_id: workspace.ownerId, default_channel_id: channel.id },
    };
  }

  async listMine(userId: string | undefined) {
    const uid = this.requireUser(userId);
    const memberships = await this.workspaceMemberRepo.find({
      where: { userId: uid },
      relations: { workspace: true },
      order: { createdAt: 'DESC' },
    });

    return {
      ok: true,
      workspaces: memberships.map((m) => ({ id: m.workspace.id, name: m.workspace.name, owner_id: m.workspace.ownerId, my_role: m.role })),
    };
  }

  async listMembers(userId: string | undefined, workspaceId: string) {
    const uid = this.requireUser(userId);
    await this.ensureWorkspaceMember(uid, workspaceId);

    const rows = await this.workspaceMemberRepo.find({ where: { workspaceId }, order: { createdAt: 'ASC' } });
    const userIds = rows.map((m) => m.userId);
    const users = await this.resolveUsersByIds(uid, userIds);
    const userMap = new Map(users.map((u) => [u.id, u]));

    return {
      ok: true,
      members: rows.map((m) => ({
        user_id: m.userId,
        role: m.role,
        name: userMap.get(m.userId)?.name ?? null,
        username: userMap.get(m.userId)?.username ?? null,
        avatar_url: userMap.get(m.userId)?.avatar_url ?? null,
      })),
    };
  }

  async inviteByUsernames(userId: string | undefined, workspaceId: string, usernames: string[]) {
    const uid = this.requireUser(userId);
    await this.ensureWorkspaceMember(uid, workspaceId);

    const normalized = Array.from(new Set((usernames ?? []).map((it) => it.trim().toLowerCase()).filter(Boolean)));
    if (normalized.length === 0) return { ok: true, added: [], missing: [] };

    const users = await this.resolveUsersByUsername(uid, normalized);
    const foundMap = new Map(users.map((u) => [u.username.toLowerCase(), u]));
    const foundIds = users.map((u) => u.id);

    if (foundIds.length) {
      const existing = await this.workspaceMemberRepo.find({ where: { workspaceId, userId: In(foundIds) } });
      const existingSet = new Set(existing.map((m) => m.userId));
      const toCreate = users
        .filter((u) => !existingSet.has(u.id))
        .map((u) => this.workspaceMemberRepo.create({ workspaceId, userId: u.id, role: WorkspaceRole.MEMBER }));
      if (toCreate.length) await this.workspaceMemberRepo.save(toCreate);
    }

    const missing = normalized.filter((u) => !foundMap.has(u));
    return { ok: true, added: users.map((u) => ({ user_id: u.id, username: u.username, name: u.name ?? null })), missing };
  }

  async createChannel(userId: string | undefined, workspaceId: string, name: string) {
    const uid = this.requireUser(userId);
    const member = await this.ensureWorkspaceMember(uid, workspaceId);

    if (![WorkspaceRole.OWNER, WorkspaceRole.ADMIN].includes(member.role)) {
      throw new ForbiddenException('Only OWNER/ADMIN can create channels');
    }

    const channel = await this.channelRepo.save(this.channelRepo.create({ workspaceId, name, isPrivate: false, createdBy: uid }));
    await this.channelMemberRepo.save(this.channelMemberRepo.create({ channelId: channel.id, userId: uid, role: ChannelRole.OWNER }));

    return { ok: true, channel: { id: channel.id, workspace_id: channel.workspaceId, name: channel.name, is_private: channel.isPrivate } };
  }

  async channelDetail(userId: string | undefined, workspaceId: string, channelId: string) {
    const uid = this.requireUser(userId);
    await this.ensureWorkspaceMember(uid, workspaceId);

    const channel = await this.channelRepo.findOne({ where: { id: channelId, workspaceId } });
    if (!channel) return { ok: false, message: 'Channel not found' };

    const count = await this.channelMemberRepo.count({ where: { channelId } });
    return { ok: true, channel: { id: channel.id, name: channel.name, workspace_id: channel.workspaceId, member_count: count } };
  }

  async updateChannel(userId: string | undefined, workspaceId: string, channelId: string, name?: string) {
    const uid = this.requireUser(userId);
    const wsMember = await this.ensureWorkspaceMember(uid, workspaceId);
    if (![WorkspaceRole.OWNER, WorkspaceRole.ADMIN].includes(wsMember.role)) {
      throw new ForbiddenException('Only OWNER/ADMIN can edit channels');
    }

    const channel = await this.channelRepo.findOne({ where: { id: channelId, workspaceId } });
    if (!channel) return { ok: false, message: 'Channel not found' };

    if (typeof name === 'string' && name.trim()) {
      channel.name = name.trim();
      await this.channelRepo.save(channel);
    }

    return { ok: true, channel: { id: channel.id, name: channel.name, workspace_id: channel.workspaceId } };
  }

  async channelMembers(userId: string | undefined, workspaceId: string, channelId: string) {
    const uid = this.requireUser(userId);
    await this.ensureWorkspaceMember(uid, workspaceId);

    const channel = await this.channelRepo.findOne({ where: { id: channelId, workspaceId } });
    if (!channel) return { ok: false, message: 'Channel not found' };

    const members = await this.channelMemberRepo.find({ where: { channelId }, order: { createdAt: 'ASC' } });
    const users = await this.resolveUsersByIds(uid, members.map((m) => m.userId));
    const userMap = new Map(users.map((u) => [u.id, u]));

    return {
      ok: true,
      members: members.map((m) => ({
        user_id: m.userId,
        role: m.role,
        name: userMap.get(m.userId)?.name ?? null,
        username: userMap.get(m.userId)?.username ?? null,
        email: userMap.get(m.userId)?.email ?? null,
        avatar_url: userMap.get(m.userId)?.avatar_url ?? null,
      })),
    };
  }

  async kickMember(userId: string | undefined, workspaceId: string, channelId: string, targetUserId: string) {
    const uid = this.requireUser(userId);
    const wsMember = await this.ensureWorkspaceMember(uid, workspaceId);
    if (![WorkspaceRole.OWNER, WorkspaceRole.ADMIN].includes(wsMember.role)) {
      throw new ForbiddenException('Only OWNER/ADMIN can kick members');
    }

    if (uid === targetUserId) {
      throw new ForbiddenException('Use leave channel for yourself');
    }

    await this.channelMemberRepo.delete({ channelId, userId: targetUserId });
    return { ok: true };
  }

  async joinChannel(userId: string | undefined, workspaceId: string, channelId: string) {
    const uid = this.requireUser(userId);
    await this.ensureWorkspaceMember(uid, workspaceId);

    const channel = await this.channelRepo.findOne({ where: { id: channelId, workspaceId } });
    if (!channel) return { ok: false, message: 'Channel not found' };
    if (channel.isPrivate) throw new ForbiddenException('Private channel requires invitation');

    const exists = await this.channelMemberRepo.findOne({ where: { channelId, userId: uid } });
    if (!exists) {
      await this.channelMemberRepo.save(this.channelMemberRepo.create({ channelId, userId: uid, role: ChannelRole.MEMBER }));
    }

    return { ok: true };
  }

  async leaveChannel(userId: string | undefined, workspaceId: string, channelId: string) {
    const uid = this.requireUser(userId);
    const channel = await this.channelRepo.findOne({ where: { id: channelId, workspaceId } });
    if (!channel) return { ok: false, message: 'Channel not found' };

    await this.channelMemberRepo.delete({ channelId, userId: uid });
    return { ok: true };
  }

  async sidebarChannels(userId: string | undefined, workspaceId: string) {
    const uid = this.requireUser(userId);
    const members = await this.channelMemberRepo.find({ where: { userId: uid }, relations: { channel: true }, order: { createdAt: 'ASC' } });

    const channels = members
      .map((m) => m.channel)
      .filter((c) => c.workspaceId === workspaceId)
      .map((c) => ({ id: c.id, name: c.name, workspace_id: c.workspaceId }));

    return { ok: true, channels };
  }
}
