# One separate cloud per client

Each client can have their own database, login service, and POS server. All clients use the same
app and the same POS web page. A **store code** (like `bean-bar`) tells the app which cloud to use.

Client files hold passwords. They are in `C:\Users\<you>\XimoClients`, outside this repository.
Keep a private backup of that folder. Set `XIMO_CLIENTS_DIR` to use another folder.

## Once, before the first client

1. Website database: run `supabase/migrations/20261223010000_pos_servers.sql` from the website project.
2. Website server: set `POS_SERVERS_KEY` to random text of 32 or more characters.
3. POS app and POS web page: build with
   `EXPO_PUBLIC_STORE_DIRECTORY_URL=https://<website server>/api/public/stores`.
   Keep the other `EXPO_PUBLIC_*` values while some clients still use the shared server.
4. Set `XIMO_POS_WEB_URL` on this PC to the POS web page, so new client files already have it.
5. In Supabase, open Database > Settings > SSL and download the certificate. Save it as
   `XimoClients\supabase-ca.crt`. The commands use it to prove they talk to the real database.

## Add a client

1. In Supabase, create a new project for the client.
2. Run `npm run cloud -- new bean-bar`. Fill in the file that it names.
3. Run `npm run cloud -- setup bean-bar`. It prepares the database and writes
   `bean-bar.server.env`.
4. In that Supabase project:
   - Authentication > URL Configuration: set the Site URL and Redirect URL that the command shows.
   - Authentication > Emails: paste `supabase/templates/owner-invite.html` (Invite user) and
     `supabase/templates/owner-recovery.html` (Reset password).
   - Authentication > SMTP: add your email sender. Without it, Supabase sends to your own team
     only, so the client never receives the password link.
   - Authentication > Sign In: turn off new sign-ups. The admin page creates the owner.
5. On the client's host, run the server from the `Dockerfile` in this repository with the settings
   from `bean-bar.server.env`.
6. Run `npm run cloud -- setup bean-bar` again. It prints a connection key.
7. On the admin page, open Servers and paste the key. Then press New client and choose `bean-bar`.
8. Give the client their store code. The emailed link connects its own device by itself.

## Update clients

Start Docker Desktop first. It makes the backups.

1. Test the new version on one client: `npm run cloud -- update bean-bar`.
2. Update everyone: `npm run cloud -- update all`.
3. Wait a few minutes, then run `npm run cloud -- check all`.

Before a database change, the command saves a backup in `XimoClients\backups`. If the backup
fails, that client is not changed. If one client fails, the others still update, and the command
lists the clients that need attention.

Add the host's deploy link as `DEPLOY_HOOK_URL` in the client file to install the new server
automatically. Without it, install the new server by hand.

Database changes run before the new server starts. Write them so the old server still works.

## A database that already exists

The tool refuses a POS database that it did not set up. To manage one, make its client file, then
name the last migration it already has:

`npm run cloud -- adopt old-shop 0041_registered_website_clients.sql`

Check the name with care. The files up to that name are marked as done and never run.
