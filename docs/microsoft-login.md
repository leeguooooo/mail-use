# Microsoft mailbox sign-in on macOS

This opt-in preview uses the registered mail-use public client. To use your own registration, set `MAIL_USE_MICROSOFT_CLIENT_ID` for both the CLI and the background service. Configure a desktop redirect to `http://localhost` and allow both organizational and personal Microsoft accounts. Do not create a client secret.

Run `mail-use account microsoft you@example.org` in a terminal. The default browser opens Microsoft's sign-in page. Check the account and the requested permissions before approving. The client asks for delegated IMAP access and SMTP sending. MSAL also requests offline access to renew the session. The mailbox must allow IMAP. If the organization disables SMTP AUTH, the mailbox can still receive mail.

A successful IMAP check is required before saving. The token cache goes in the Mac login keychain. Only its reference is kept in the account file. If the keychain is unavailable, setup fails. Later connections refresh silently or ask you to sign in again. Use `--force` only to replace the saved entry for the same email address. Removing the account removes the local cache reference. Revoking access with Microsoft is separate.

Clients that support browser sign-in set `MAIL_USE_BROWSER_AUTH=1` when running `account plan`. Only with a configured public client does the plan return `kind=microsoft_oauth`. The UI should offer a confirmation button and then invoke the foreground command. Never ask the user for a Microsoft password or accept an authorization URL supplied by an email provider.
