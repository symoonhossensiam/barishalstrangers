# Barishal Strangers (static site for Vercel + Supabase)

Anonymous 1-to-1 chat. The website is plain static files. Supabase Realtime (free) does live matching and messaging.

## Setup (about 10 minutes, all free)

1. **Supabase**: create a project at supabase.com. Open *SQL Editor*, paste `supabase.sql`, run it.
2. In Supabase go to *Project Settings > API*. Copy the **Project URL** and the **anon public key**.
3. Edit `config.js`: paste both values. Optionally set `CONTACT_EMAIL`.
4. **Vercel**: upload this folder to a GitHub repo, then in Vercel choose *Add New > Project*, import the repo, leave all build settings empty, and Deploy. (Or run `npx vercel --prod` inside this folder.)
5. Your site is live at `https://your-project.vercel.app` (free). A custom domain can be added later in *Vercel > Settings > Domains*.

Test with two browser windows (one private): accept the gate in both and you will be matched.

## Moderation

- Reports: Supabase > Table Editor > `reports` (reason, last 20 messages, device ids).
- To ban: copy `reported_dev` into the `banned_devices` table (`device_id` column). That device is blocked on its next visit.

## Honest limits

- Free Supabase allows about 200 people online at once. Upgrade if you outgrow it.
- No server means no real enforcement: rate limits, link filtering and bans run in the browser. A technical user can bypass them. Device bans are easy to evade. For serious moderation, add a server (e.g. Supabase Edge Functions or a small Node host).
- Report transcripts come from the reporter's browser, so they can be faked. Treat them as hints.
- Chats are not saved by the site; the realtime service only relays them. Only reports are stored.
- The 18+ check is self-declared. Anonymous chat sites attract abuse: monitor reports and check the laws in your country before a public launch.
