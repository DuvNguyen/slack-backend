import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { AppService } from './app.service';
import { WorkspaceRole } from './entities/workspace-member.entity';

@Controller('api/v1')
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Post('workspaces')
  createWorkspace(
    @Headers('x-user-id') userId: string | undefined,
    @Body() body: { name: string },
  ) {
    return this.appService.createWorkspace(userId, body.name);
  }

  @Get('workspaces/mine')
  mine(@Headers('x-user-id') userId: string | undefined) {
    return this.appService.listMine(userId);
  }

  @Get('workspaces/:workspaceId/members')
  members(
    @Headers('x-user-id') userId: string | undefined,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.appService.listMembers(userId, workspaceId);
  }

  @Post('workspaces/:workspaceId/invite-usernames')
  inviteByUsername(
    @Headers('x-user-id') userId: string | undefined,
    @Param('workspaceId') workspaceId: string,
    @Body() body: { usernames: string[] },
  ) {
    return this.appService.inviteByUsernames(
      userId,
      workspaceId,
      body.usernames ?? [],
    );
  }

  @Post('workspaces/:workspaceId/invite-emails')
  inviteByEmail(
    @Headers('x-user-id') userId: string | undefined,
    @Param('workspaceId') workspaceId: string,
    @Body() body: { emails: string[]; role?: WorkspaceRole },
  ) {
    return this.appService.inviteByEmails(
      userId,
      workspaceId,
      body.emails ?? [],
      body.role ?? WorkspaceRole.MEMBER,
    );
  }

  @Get('invitations/public/:token')
  invitationInfo(@Param('token') token: string) {
    return this.appService.invitationInfo(token);
  }

  @Post('invitations/accept/:token')
  acceptInvitation(
    @Headers('x-user-id') userId: string | undefined,
    @Param('token') token: string,
  ) {
    return this.appService.acceptInvitation(userId, token);
  }

  @Post('channels/workspaces/:workspaceId')
  createChannel(
    @Headers('x-user-id') userId: string | undefined,
    @Param('workspaceId') workspaceId: string,
    @Body() body: { name: string; isPrivate?: boolean; memberIds?: string[] },
  ) {
    return this.appService.createChannel(
      userId,
      workspaceId,
      body.name,
      body.isPrivate ?? false,
      body.memberIds ?? [],
    );
  }

  @Post('channels/workspace/:workspaceId/:channelId/invite-usernames')
  inviteChannelMembersByUsername(
    @Headers('x-user-id') userId: string | undefined,
    @Param('workspaceId') workspaceId: string,
    @Param('channelId') channelId: string,
    @Body() body: { usernames: string[] },
  ) {
    return this.appService.inviteToChannelByUsernames(
      userId,
      workspaceId,
      channelId,
      body.usernames ?? [],
    );
  }

  @Post('channels/workspace/:workspaceId/:channelId/invite-users')
  inviteChannelMembersByUserId(
    @Headers('x-user-id') userId: string | undefined,
    @Param('workspaceId') workspaceId: string,
    @Param('channelId') channelId: string,
    @Body() body: { userIds: string[] },
  ) {
    return this.appService.inviteToChannelByUserIds(
      userId,
      workspaceId,
      channelId,
      body.userIds ?? [],
    );
  }

  @Get('channels/workspace/:workspaceId/:channelId')
  channelDetail(
    @Headers('x-user-id') userId: string | undefined,
    @Param('workspaceId') workspaceId: string,
    @Param('channelId') channelId: string,
  ) {
    return this.appService.channelDetail(userId, workspaceId, channelId);
  }

  @Patch('channels/workspace/:workspaceId/:channelId')
  updateChannel(
    @Headers('x-user-id') userId: string | undefined,
    @Param('workspaceId') workspaceId: string,
    @Param('channelId') channelId: string,
    @Body() body: { name?: string; isPrivate?: boolean },
  ) {
    return this.appService.updateChannel(
      userId,
      workspaceId,
      channelId,
      body.name,
      body.isPrivate,
    );
  }

  @Get('channels/workspace/:workspaceId/:channelId/members')
  channelMembers(
    @Headers('x-user-id') userId: string | undefined,
    @Param('workspaceId') workspaceId: string,
    @Param('channelId') channelId: string,
  ) {
    return this.appService.channelMembers(userId, workspaceId, channelId);
  }

  @Delete('channels/workspace/:workspaceId/:channelId/members/:targetUserId')
  kickMember(
    @Headers('x-user-id') userId: string | undefined,
    @Param('workspaceId') workspaceId: string,
    @Param('channelId') channelId: string,
    @Param('targetUserId') targetUserId: string,
  ) {
    return this.appService.kickMember(
      userId,
      workspaceId,
      channelId,
      targetUserId,
    );
  }

  @Post('channels/workspace/:workspaceId/:channelId/join')
  join(
    @Headers('x-user-id') userId: string | undefined,
    @Param('workspaceId') workspaceId: string,
    @Param('channelId') channelId: string,
  ) {
    return this.appService.joinChannel(userId, workspaceId, channelId);
  }

  @Delete('channels/workspace/:workspaceId/:channelId/leave')
  leave(
    @Headers('x-user-id') userId: string | undefined,
    @Param('workspaceId') workspaceId: string,
    @Param('channelId') channelId: string,
  ) {
    return this.appService.leaveChannel(userId, workspaceId, channelId);
  }

  @Get('workspaces/:workspaceId/sidebar/channels')
  sidebar(
    @Headers('x-user-id') userId: string | undefined,
    @Param('workspaceId') workspaceId: string,
  ) {
    return this.appService.sidebarChannels(userId, workspaceId);
  }
}
