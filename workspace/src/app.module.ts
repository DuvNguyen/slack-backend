import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ChannelMember } from './entities/channel-member.entity';
import { Channel } from './entities/channel.entity';
import { WorkspaceInvitation } from './entities/workspace-invitation.entity';
import { WorkspaceMember } from './entities/workspace-member.entity';
import { Workspace } from './entities/workspace.entity';

@Module({
  imports: [
    TypeOrmModule.forRoot({
      type: 'postgres',
      url:
        process.env.WORKSPACE_DATABASE_URL ??
        'postgresql://postgres:postgres@localhost:5434/workspace_db',
      entities: [
        Workspace,
        WorkspaceMember,
        Channel,
        ChannelMember,
        WorkspaceInvitation,
      ],
      synchronize: true,
    }),
    TypeOrmModule.forFeature([
      Workspace,
      WorkspaceMember,
      Channel,
      ChannelMember,
      WorkspaceInvitation,
    ]),
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
