import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'crypto';
import { In, Repository } from 'typeorm';
import * as nodemailer from 'nodemailer';
import { getInvitationEmailHtml } from './templates/invitation.template';
import { ChannelMember, ChannelRole } from './entities/channel-member.entity';
import { Channel } from './entities/channel.entity';
import {
  WorkspaceInvitation,
  WorkspaceInvitationStatus,
} from './entities/workspace-invitation.entity';
import {
  WorkspaceMember,
  WorkspaceRole,
} from './entities/workspace-member.entity';
import { Workspace } from './entities/workspace.entity';

type IdentityUser = {
  id: string;
  username: string;
  name?: string | null;
  display_name?: string | null;
  email?: string;
  avatar_url?: string | null;
  status_text?: string | null;
  phone?: string | null;
};

@Injectable()
export class AppService {
  constructor(
    @InjectRepository(Workspace)
    private readonly workspaceRepo: Repository<Workspace>,
    @InjectRepository(WorkspaceMember)
    private readonly workspaceMemberRepo: Repository<WorkspaceMember>,
    @InjectRepository(Channel)
    private readonly channelRepo: Repository<Channel>,
    @InjectRepository(ChannelMember)
    private readonly channelMemberRepo: Repository<ChannelMember>,
    @InjectRepository(WorkspaceInvitation)
    private readonly invitationRepo: Repository<WorkspaceInvitation>,
  ) {}

  private requireUser(userId?: string) {
    if (!userId) throw new UnauthorizedException('Missing x-user-id');
    return userId;
  }

  private identityBase() {
    return process.env.IDENTITY_INTERNAL_URL ?? 'http://localhost:3001';
  }

  private appBaseUrl() {
    return process.env.FRONTEND_BASE_URL ?? 'http://localhost:3005';
  }

  private inviteTtlHours() {
    return Math.max(1, Number(process.env.INVITE_TOKEN_TTL_HOURS ?? 168));
  }

  private normalizeEmail(email: string) {
    return email.trim().toLowerCase();
  }

  private hashToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private async resolveUsersByUsername(userId: string, usernames: string[]) {
    const res = await fetch(
      `${this.identityBase()}/api/v1/users/by-usernames`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-user-id': userId },
        body: JSON.stringify({ usernames }),
      },
    );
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

  private async resolveUsersByEmails(userId: string, emails: string[]) {
    const res = await fetch(`${this.identityBase()}/api/v1/users/by-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': userId },
      body: JSON.stringify({ emails }),
    });
    if (!res.ok) return [] as IdentityUser[];
    const data = (await res.json()) as { users?: IdentityUser[] };
    return data.users ?? [];
  }

  private async ensureWorkspaceMember(uid: string, workspaceId: string) {
    const member = await this.workspaceMemberRepo.findOne({
      where: { workspaceId, userId: uid },
    });
    if (!member) throw new ForbiddenException('You are not a workspace member');
    return member;
  }

  private async ensureWorkspaceAdminOrOwner(uid: string, workspaceId: string) {
    const member = await this.ensureWorkspaceMember(uid, workspaceId);
    if (![WorkspaceRole.OWNER, WorkspaceRole.ADMIN].includes(member.role)) {
      throw new ForbiddenException('Only OWNER/ADMIN can perform this action');
    }
    return member;
  }

  private buildInviteLink(token: string) {
    return `${this.appBaseUrl()}/invite/accept?token=${encodeURIComponent(token)}`;
  }

  private async sendInvitationEmail(
    email: string,
    inviteLink: string,
    workspaceName: string,
  ) {
    const smtpHost = process.env.SMTP_HOST;
    const smtpPort = process.env.SMTP_PORT
      ? Number(process.env.SMTP_PORT)
      : 587;
    const smtpUser = process.env.SMTP_USER;
    const smtpPass = process.env.SMTP_PASS;
    const fromEmail = process.env.INVITE_FROM_EMAIL || smtpUser;

    const emailHtml = getInvitationEmailHtml(workspaceName, inviteLink);

    if (smtpHost && smtpUser && smtpPass) {
      try {
        const transporter = nodemailer.createTransport({
          host: smtpHost,
          port: smtpPort,
          secure: smtpPort === 465,
          auth: {
            user: smtpUser,
            pass: smtpPass,
          },
        });

        await transporter.sendMail({
          from: fromEmail,
          to: email,
          subject: `You're invited to join ${workspaceName}`,
          html: emailHtml,
        });

        console.log(`[invite-email] Sent via SMTP to ${email}`);
        return;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(
          `[invite-email] SMTP failed: ${msg}. Trying Resend fallback...`,
        );
      }
    }

    const resendApiKey = process.env.RESEND_API_KEY;

    if (!resendApiKey || !fromEmail) {
      // Dev fallback: keep log for manual testing.
      console.log(
        `[invite-email] to=${email} workspace=${workspaceName} link=${inviteLink}`,
      );
      return;
    }

    try {
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [email],
          subject: `You're invited to join ${workspaceName}`,
          html: emailHtml,
        }),
      });
      console.log(`[invite-email] Sent via Resend to ${email}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[invite-email] Resend failed: ${msg}`);
    }
  }

  async createWorkspace(userId: string | undefined, name: string) {
    const uid = this.requireUser(userId);
    const workspace = await this.workspaceRepo.save(
      this.workspaceRepo.create({ name, ownerId: uid }),
    );

    await this.workspaceMemberRepo.save(
      this.workspaceMemberRepo.create({
        workspaceId: workspace.id,
        userId: uid,
        role: WorkspaceRole.OWNER,
      }),
    );

    const channel = await this.channelRepo.save(
      this.channelRepo.create({
        workspaceId: workspace.id,
        name: 'general',
        isPrivate: false,
        createdBy: uid,
      }),
    );

    await this.channelMemberRepo.save(
      this.channelMemberRepo.create({
        channelId: channel.id,
        userId: uid,
        role: ChannelRole.OWNER,
      }),
    );

    return {
      ok: true,
      workspace: {
        id: workspace.id,
        name: workspace.name,
        owner_id: workspace.ownerId,
        default_channel_id: channel.id,
      },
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
      workspaces: memberships.map((m) => ({
        id: m.workspace.id,
        name: m.workspace.name,
        owner_id: m.workspace.ownerId,
        my_role: m.role,
      })),
    };
  }

  async listMembers(userId: string | undefined, workspaceId: string) {
    const uid = this.requireUser(userId);
    await this.ensureWorkspaceMember(uid, workspaceId);

    const rows = await this.workspaceMemberRepo.find({
      where: { workspaceId },
      order: { createdAt: 'ASC' },
    });
    const userIds = rows.map((m) => m.userId);
    const users = await this.resolveUsersByIds(uid, userIds);
    const userMap = new Map(users.map((u) => [u.id, u]));

    return {
      ok: true,
      members: rows.map((m) => ({
        user_id: m.userId,
        role: m.role,
        name: userMap.get(m.userId)?.name ?? null,
        display_name: userMap.get(m.userId)?.display_name ?? null,
        status_text: userMap.get(m.userId)?.status_text ?? null,
        phone: userMap.get(m.userId)?.phone ?? null,
        username: userMap.get(m.userId)?.username ?? null,
        avatar_url: userMap.get(m.userId)?.avatar_url ?? null,
      })),
    };
  }

  async inviteByUsernames(
    userId: string | undefined,
    workspaceId: string,
    usernames: string[],
  ) {
    const uid = this.requireUser(userId);
    await this.ensureWorkspaceMember(uid, workspaceId);

    const normalized = Array.from(
      new Set(
        (usernames ?? []).map((it) => it.trim().toLowerCase()).filter(Boolean),
      ),
    );
    if (normalized.length === 0) return { ok: true, added: [], missing: [] };

    const users = await this.resolveUsersByUsername(uid, normalized);
    const foundMap = new Map(users.map((u) => [u.username.toLowerCase(), u]));
    const foundIds = users.map((u) => u.id);

    if (foundIds.length) {
      const existing = await this.workspaceMemberRepo.find({
        where: { workspaceId, userId: In(foundIds) },
      });
      const existingSet = new Set(existing.map((m) => m.userId));
      const toCreate = users
        .filter((u) => !existingSet.has(u.id))
        .map((u) =>
          this.workspaceMemberRepo.create({
            workspaceId,
            userId: u.id,
            role: WorkspaceRole.MEMBER,
          }),
        );
      if (toCreate.length) await this.workspaceMemberRepo.save(toCreate);
    }

    const missing = normalized.filter((u) => !foundMap.has(u));
    return {
      ok: true,
      added: users.map((u) => ({
        user_id: u.id,
        username: u.username,
        name: u.name ?? null,
      })),
      missing,
    };
  }

  async inviteByEmails(
    userId: string | undefined,
    workspaceId: string,
    emails: string[],
    role: WorkspaceRole = WorkspaceRole.MEMBER,
  ) {
    const uid = this.requireUser(userId);
    await this.ensureWorkspaceAdminOrOwner(uid, workspaceId);

    const workspace = await this.workspaceRepo.findOne({
      where: { id: workspaceId },
    });
    if (!workspace) throw new NotFoundException('Workspace not found');

    const normalizedEmails = Array.from(
      new Set(
        (emails ?? []).map((x) => this.normalizeEmail(x)).filter(Boolean),
      ),
    );
    if (normalizedEmails.length === 0)
      return { ok: true, invitations: [], skipped: [] };

    const users = await this.resolveUsersByEmails(uid, normalizedEmails);
    const userEmailToId = new Map(
      users.map((u) => [this.normalizeEmail(u.email ?? ''), u.id]),
    );

    const existingMemberIds = users.length
      ? new Set(
          (
            await this.workspaceMemberRepo.find({
              where: { workspaceId, userId: In(users.map((u) => u.id)) },
            })
          ).map((m) => m.userId),
        )
      : new Set<string>();

    const invitations: Array<{
      email: string;
      invitation_id: string;
      invite_link: string;
      expires_at: Date;
    }> = [];
    const skipped: Array<{ email: string; reason: string }> = [];

    for (const email of normalizedEmails) {
      const existingUserId = userEmailToId.get(email);
      if (existingUserId && existingMemberIds.has(existingUserId)) {
        skipped.push({ email, reason: 'already_workspace_member' });
        continue;
      }

      const rawToken = randomBytes(32).toString('hex');
      const tokenHash = this.hashToken(rawToken);
      const expiresAt = new Date(
        Date.now() + this.inviteTtlHours() * 3600 * 1000,
      );

      const invitation = this.invitationRepo.create({
        workspaceId,
        email,
        role,
        invitedByUserId: uid,
        tokenHash,
        status: WorkspaceInvitationStatus.PENDING,
        expiresAt,
        acceptedAt: null,
        acceptedByUserId: null,
      });

      const saved = await this.invitationRepo.save(invitation);
      const inviteLink = this.buildInviteLink(rawToken);
      await this.sendInvitationEmail(email, inviteLink, workspace.name);

      invitations.push({
        email,
        invitation_id: saved.id,
        invite_link: inviteLink,
        expires_at: expiresAt,
      });
    }

    return { ok: true, invitations, skipped };
  }

  async invitationInfo(token: string) {
    const tokenHash = this.hashToken(token);
    const invitation = await this.invitationRepo.findOne({
      where: { tokenHash },
    });
    if (!invitation) throw new NotFoundException('Invitation not found');

    const workspace = await this.workspaceRepo.findOne({
      where: { id: invitation.workspaceId },
    });
    if (!workspace) throw new NotFoundException('Workspace not found');

    const now = new Date();
    const isExpired = invitation.expiresAt.getTime() < now.getTime();
    const status =
      isExpired && invitation.status === WorkspaceInvitationStatus.PENDING
        ? WorkspaceInvitationStatus.EXPIRED
        : invitation.status;

    return {
      ok: true,
      invitation: {
        id: invitation.id,
        workspace_id: invitation.workspaceId,
        workspace_name: workspace.name,
        email: invitation.email,
        role: invitation.role,
        status,
        expires_at: invitation.expiresAt,
      },
    };
  }

  async acceptInvitation(userId: string | undefined, token: string) {
    const uid = this.requireUser(userId);
    const tokenHash = this.hashToken(token);

    const invitation = await this.invitationRepo.findOne({
      where: { tokenHash },
    });
    if (!invitation) throw new NotFoundException('Invitation not found');

    if (invitation.status !== WorkspaceInvitationStatus.PENDING) {
      throw new ForbiddenException('Invitation is no longer active');
    }

    if (invitation.expiresAt.getTime() < Date.now()) {
      invitation.status = WorkspaceInvitationStatus.EXPIRED;
      await this.invitationRepo.save(invitation);
      throw new ForbiddenException('Invitation has expired');
    }

    const users = await this.resolveUsersByIds(uid, [uid]);
    const me = users[0];
    if (
      !me?.email ||
      this.normalizeEmail(me.email) !== this.normalizeEmail(invitation.email)
    ) {
      throw new ForbiddenException(
        'Invitation email does not match your account',
      );
    }

    const existingMember = await this.workspaceMemberRepo.findOne({
      where: { workspaceId: invitation.workspaceId, userId: uid },
    });
    if (!existingMember) {
      await this.workspaceMemberRepo.save(
        this.workspaceMemberRepo.create({
          workspaceId: invitation.workspaceId,
          userId: uid,
          role: invitation.role,
        }),
      );

      // Add user to all public channels in this workspace (e.g. general)
      const publicChannels = await this.channelRepo.find({
        where: { workspaceId: invitation.workspaceId, isPrivate: false },
      });
      for (const channel of publicChannels) {
        const alreadyInChannel = await this.channelMemberRepo.findOne({
          where: { channelId: channel.id, userId: uid },
        });
        if (!alreadyInChannel) {
          await this.channelMemberRepo.save(
            this.channelMemberRepo.create({
              channelId: channel.id,
              userId: uid,
              role: ChannelRole.MEMBER,
            }),
          );
        }
      }
    }

    invitation.status = WorkspaceInvitationStatus.ACCEPTED;
    invitation.acceptedAt = new Date();
    invitation.acceptedByUserId = uid;
    await this.invitationRepo.save(invitation);

    return { ok: true, workspace_id: invitation.workspaceId };
  }

  async createChannel(
    userId: string | undefined,
    workspaceId: string,
    name: string,
    isPrivate = false,
    memberIds: string[] = [],
  ) {
    const uid = this.requireUser(userId);
    const member = await this.ensureWorkspaceMember(uid, workspaceId);

    if (![WorkspaceRole.OWNER, WorkspaceRole.ADMIN].includes(member.role)) {
      throw new ForbiddenException('Only OWNER/ADMIN can create channels');
    }

    const channel = await this.channelRepo.save(
      this.channelRepo.create({ workspaceId, name, isPrivate, createdBy: uid }),
    );
    const workspaceMembers = await this.workspaceMemberRepo.find({
      where: { workspaceId },
    });
    const workspaceMemberIds = new Set(
      workspaceMembers.map((row) => row.userId),
    );
    const selectedMemberIds = new Set(
      memberIds.filter((memberId) => workspaceMemberIds.has(memberId)),
    );
    selectedMemberIds.add(uid);

    const channelMembers = isPrivate
      ? Array.from(selectedMemberIds)
      : Array.from(workspaceMemberIds);

    await this.channelMemberRepo.save(
      channelMembers.map((memberId) =>
        this.channelMemberRepo.create({
          channelId: channel.id,
          userId: memberId,
          role: memberId === uid ? ChannelRole.OWNER : ChannelRole.MEMBER,
        }),
      ),
    );

    return {
      ok: true,
      channel: {
        id: channel.id,
        workspace_id: channel.workspaceId,
        name: channel.name,
        is_private: channel.isPrivate,
      },
    };
  }

  async inviteToChannelByUsernames(
    userId: string | undefined,
    workspaceId: string,
    channelId: string,
    usernames: string[],
  ) {
    const uid = this.requireUser(userId);
    const wsMember = await this.ensureWorkspaceMember(uid, workspaceId);
    if (![WorkspaceRole.OWNER, WorkspaceRole.ADMIN].includes(wsMember.role)) {
      throw new ForbiddenException(
        'Only OWNER/ADMIN can invite channel members',
      );
    }

    const channel = await this.channelRepo.findOne({
      where: { id: channelId, workspaceId },
    });
    if (!channel) return { ok: false, message: 'Channel not found' };

    const normalized = Array.from(
      new Set(
        (usernames ?? []).map((it) => it.trim().toLowerCase()).filter(Boolean),
      ),
    );
    if (normalized.length === 0) return { ok: true, added: [], missing: [] };

    const users = await this.resolveUsersByUsername(uid, normalized);
    const foundMap = new Map(users.map((u) => [u.username.toLowerCase(), u]));

    const workspaceMembers = await this.workspaceMemberRepo.find({
      where: { workspaceId, userId: In(users.map((u) => u.id)) },
    });
    const workspaceMemberSet = new Set(workspaceMembers.map((m) => m.userId));

    const allowedUsers = users.filter((u) => workspaceMemberSet.has(u.id));
    const existing = await this.channelMemberRepo.find({
      where: { channelId, userId: In(allowedUsers.map((u) => u.id)) },
    });
    const existingSet = new Set(existing.map((m) => m.userId));

    const toCreate = allowedUsers
      .filter((u) => !existingSet.has(u.id))
      .map((u) =>
        this.channelMemberRepo.create({
          channelId,
          userId: u.id,
          role: ChannelRole.MEMBER,
        }),
      );

    if (toCreate.length) await this.channelMemberRepo.save(toCreate);

    const missing = normalized.filter((u) => !foundMap.has(u));
    const notInWorkspace = users
      .filter((u) => !workspaceMemberSet.has(u.id))
      .map((u) => u.username);

    return {
      ok: true,
      added: allowedUsers.map((u) => ({
        user_id: u.id,
        username: u.username,
        name: u.name ?? null,
      })),
      missing,
      not_in_workspace: notInWorkspace,
    };
  }

  async inviteToChannelByUserIds(
    userId: string | undefined,
    workspaceId: string,
    channelId: string,
    userIds: string[],
  ) {
    const uid = this.requireUser(userId);
    const wsMember = await this.ensureWorkspaceMember(uid, workspaceId);
    if (![WorkspaceRole.OWNER, WorkspaceRole.ADMIN].includes(wsMember.role)) {
      throw new ForbiddenException(
        'Only OWNER/ADMIN can invite channel members',
      );
    }

    const channel = await this.channelRepo.findOne({
      where: { id: channelId, workspaceId },
    });
    if (!channel) return { ok: false, message: 'Channel not found' };

    const normalized = Array.from(new Set(userIds.filter(Boolean)));
    if (normalized.length === 0) return { ok: true, added: [] };

    const workspaceMembers = await this.workspaceMemberRepo.find({
      where: { workspaceId, userId: In(normalized) },
    });
    const allowedIds = workspaceMembers.map((member) => member.userId);
    if (allowedIds.length === 0) return { ok: true, added: [] };

    const existing = await this.channelMemberRepo.find({
      where: { channelId, userId: In(allowedIds) },
    });
    const existingSet = new Set(existing.map((member) => member.userId));
    const toCreate = allowedIds
      .filter((targetUserId) => !existingSet.has(targetUserId))
      .map((targetUserId) =>
        this.channelMemberRepo.create({
          channelId,
          userId: targetUserId,
          role: ChannelRole.MEMBER,
        }),
      );

    if (toCreate.length) await this.channelMemberRepo.save(toCreate);

    return { ok: true, added: toCreate.map((member) => member.userId) };
  }

  async channelDetail(
    userId: string | undefined,
    workspaceId: string,
    channelId: string,
  ) {
    const uid = this.requireUser(userId);
    await this.ensureWorkspaceMember(uid, workspaceId);

    const channel = await this.channelRepo.findOne({
      where: { id: channelId, workspaceId },
    });
    if (!channel) return { ok: false, message: 'Channel not found' };

    const count = await this.channelMemberRepo.count({ where: { channelId } });
    return {
      ok: true,
      channel: {
        id: channel.id,
        name: channel.name,
        workspace_id: channel.workspaceId,
        member_count: count,
      },
    };
  }

  async updateChannel(
    userId: string | undefined,
    workspaceId: string,
    channelId: string,
    name?: string,
    isPrivate?: boolean,
  ) {
    const uid = this.requireUser(userId);
    const wsMember = await this.ensureWorkspaceMember(uid, workspaceId);
    if (![WorkspaceRole.OWNER, WorkspaceRole.ADMIN].includes(wsMember.role)) {
      throw new ForbiddenException('Only OWNER/ADMIN can edit channels');
    }

    const channel = await this.channelRepo.findOne({
      where: { id: channelId, workspaceId },
    });
    if (!channel) return { ok: false, message: 'Channel not found' };

    if (typeof name === 'string' && name.trim()) {
      channel.name = name.trim();
    }
    if (typeof isPrivate === 'boolean' && channel.isPrivate !== isPrivate) {
      channel.isPrivate = isPrivate;
      if (!isPrivate) {
        const workspaceMembers = await this.workspaceMemberRepo.find({
          where: { workspaceId },
        });
        const existing = await this.channelMemberRepo.find({
          where: { channelId },
        });
        const existingSet = new Set(existing.map((row) => row.userId));
        const missingMembers = workspaceMembers
          .filter((row) => !existingSet.has(row.userId))
          .map((row) =>
            this.channelMemberRepo.create({
              channelId,
              userId: row.userId,
              role: ChannelRole.MEMBER,
            }),
          );
        if (missingMembers.length)
          await this.channelMemberRepo.save(missingMembers);
      }
    }
    await this.channelRepo.save(channel);

    return {
      ok: true,
      channel: {
        id: channel.id,
        name: channel.name,
        workspace_id: channel.workspaceId,
        is_private: channel.isPrivate,
      },
    };
  }

  async channelMembers(
    userId: string | undefined,
    workspaceId: string,
    channelId: string,
  ) {
    const uid = this.requireUser(userId);
    await this.ensureWorkspaceMember(uid, workspaceId);

    const channel = await this.channelRepo.findOne({
      where: { id: channelId, workspaceId },
    });
    if (!channel) return { ok: false, message: 'Channel not found' };

    const explicitMembers = await this.channelMemberRepo.find({
      where: { channelId },
      order: { createdAt: 'ASC' },
    });
    const members = channel.isPrivate
      ? explicitMembers
      : (
          await this.workspaceMemberRepo.find({
            where: { workspaceId },
            order: { createdAt: 'ASC' },
          })
        ).map((workspaceMember) => {
          const explicit = explicitMembers.find(
            (member) => member.userId === workspaceMember.userId,
          );
          return (
            explicit ??
            this.channelMemberRepo.create({
              channelId,
              userId: workspaceMember.userId,
              role: ChannelRole.MEMBER,
            })
          );
        });
    const users = await this.resolveUsersByIds(
      uid,
      members.map((m) => m.userId),
    );
    const userMap = new Map(users.map((u) => [u.id, u]));

    return {
      ok: true,
      members: members.map((m) => ({
        user_id: m.userId,
        role: m.role,
        name: userMap.get(m.userId)?.name ?? null,
        display_name: userMap.get(m.userId)?.display_name ?? null,
        status_text: userMap.get(m.userId)?.status_text ?? null,
        phone: userMap.get(m.userId)?.phone ?? null,
        username: userMap.get(m.userId)?.username ?? null,
        email: userMap.get(m.userId)?.email ?? null,
        avatar_url: userMap.get(m.userId)?.avatar_url ?? null,
      })),
    };
  }

  async kickMember(
    userId: string | undefined,
    workspaceId: string,
    channelId: string,
    targetUserId: string,
  ) {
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

  async joinChannel(
    userId: string | undefined,
    workspaceId: string,
    channelId: string,
  ) {
    const uid = this.requireUser(userId);
    await this.ensureWorkspaceMember(uid, workspaceId);

    const channel = await this.channelRepo.findOne({
      where: { id: channelId, workspaceId },
    });
    if (!channel) return { ok: false, message: 'Channel not found' };
    if (channel.isPrivate)
      throw new ForbiddenException('Private channel requires invitation');

    const exists = await this.channelMemberRepo.findOne({
      where: { channelId, userId: uid },
    });
    if (!exists) {
      await this.channelMemberRepo.save(
        this.channelMemberRepo.create({
          channelId,
          userId: uid,
          role: ChannelRole.MEMBER,
        }),
      );
    }

    return { ok: true };
  }

  async leaveChannel(
    userId: string | undefined,
    workspaceId: string,
    channelId: string,
  ) {
    const uid = this.requireUser(userId);
    const channel = await this.channelRepo.findOne({
      where: { id: channelId, workspaceId },
    });
    if (!channel) return { ok: false, message: 'Channel not found' };

    await this.channelMemberRepo.delete({ channelId, userId: uid });
    return { ok: true };
  }

  async sidebarChannels(userId: string | undefined, workspaceId: string) {
    const uid = this.requireUser(userId);
    await this.ensureWorkspaceMember(uid, workspaceId);
    const members = await this.channelMemberRepo.find({
      where: { userId: uid },
      relations: { channel: true },
      order: { createdAt: 'ASC' },
    });
    const publicChannels = await this.channelRepo.find({
      where: { workspaceId, isPrivate: false },
      order: { createdAt: 'ASC' },
    });

    const channelMap = new Map<string, Channel>();
    publicChannels.forEach((channel) => channelMap.set(channel.id, channel));
    members
      .map((member) => member.channel)
      .filter((channel) => channel.workspaceId === workspaceId)
      .forEach((channel) => channelMap.set(channel.id, channel));

    const channels = Array.from(channelMap.values())
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((c) => ({
        id: c.id,
        name: c.name,
        workspace_id: c.workspaceId,
        is_private: c.isPrivate,
      }));

    return { ok: true, channels };
  }
}
