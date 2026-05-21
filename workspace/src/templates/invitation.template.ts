export function getInvitationEmailHtml(
  workspaceName: string,
  inviteLink: string,
): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>You're invited to join ${workspaceName}</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      background-color: #f9f9f9;
      color: #333333;
      margin: 0;
      padding: 0;
    }
    .container {
      max-width: 600px;
      margin: 40px auto;
      background-color: #ffffff;
      border-radius: 8px;
      border: 1px solid #e0e0e0;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);
      overflow: hidden;
    }
    .header {
      background-color: #4A154B;
      padding: 30px;
      text-align: center;
    }
    .header h1 {
      color: #ffffff;
      margin: 0;
      font-size: 24px;
      font-weight: 700;
      letter-spacing: -0.5px;
    }
    .content {
      padding: 40px;
    }
    .content p {
      font-size: 16px;
      line-height: 1.6;
      color: #4a4a4a;
      margin: 0 0 24px 0;
    }
    .workspace-box {
      background-color: #f4edd4;
      border-left: 4px solid #4A154B;
      padding: 16px 20px;
      border-radius: 4px;
      margin-bottom: 30px;
    }
    .workspace-name {
      font-size: 18px;
      font-weight: bold;
      color: #4A154B;
      margin: 0;
    }
    .cta-container {
      text-align: center;
      margin-top: 10px;
      margin-bottom: 30px;
    }
    .cta-button {
      display: inline-block;
      background-color: #4A154B;
      color: #ffffff !important;
      text-decoration: none;
      font-size: 16px;
      font-weight: bold;
      padding: 14px 30px;
      border-radius: 4px;
      box-shadow: 0 2px 5px rgba(0,0,0,0.1);
    }
    .footer {
      background-color: #f9f9f9;
      padding: 24px 40px;
      text-align: center;
      border-top: 1px solid #eeeeee;
      font-size: 12px;
      color: #999999;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>Join your team on Slack</h1>
    </div>
    <div class="content">
      <p>Hello!</p>
      <p>You have been invited to collaborate and chat in a workspace on our Slack clone:</p>
      
      <div class="workspace-box">
        <p class="workspace-name">${workspaceName}</p>
      </div>
      
      <p>Click the button below to accept the invitation and join your teammates.</p>
      
      <div class="cta-container">
        <a href="${inviteLink}" class="cta-button" style="color: #ffffff;">Join Workspace</a>
      </div>
      
      <p>If you did not expect this email, you can safely ignore it.</p>
    </div>
    <div class="footer">
      <p>Sent with ❤️ from Slack Clone.</p>
    </div>
  </div>
</body>
</html>`;
}
