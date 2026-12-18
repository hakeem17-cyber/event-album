# Event album

Guests scan a QR code, add photos, videos and a wish from their phone, and everything
shows live on a main screen at the event. Built for Studiohakim.

The product spec and milestone tracker live in the Claude doc "Event album build spec".
This repository is at **M1, Foundations**: host sign-in, event list, create event, QR code
and a themed guest landing page. Uploads start in M2.

## What is here

| Path | What it is |
| --- | --- |
| `supabase/migrations/0001_init.sql` | Tables, limits and access rules. Run once in the Supabase SQL editor. |
| `src/lib/slots.ts` | Wish slot release: the event's wishes open in equal hourly batches. Tested in `slots.test.ts`. |
| `src/lib/themes.ts` | The five colour themes as tokens. |
| `src/proxy.ts` | Keeps the host session fresh; sends signed-out visitors to sign-in. |
| `src/app/host` | Host pages: sign-in, event list, new event, event page with QR code. |
| `src/app/e/[slug]` | Guest page. |

## Setup (free plans only)

1. **Supabase:** create a project on the Free plan. In the SQL editor, run
   `supabase/migrations/0001_init.sql`.
2. **Host user:** in Authentication > Users, add your email. Under Authentication >
   Sign In / Providers, turn off "Allow new users to sign up".
3. **Redirect URL:** in Authentication > URL Configuration, set the Site URL to your
   deployed address and add `<address>/auth/callback` to the redirect URLs.
4. **Environment:** copy `.env.example` to `.env.local` (or set the same names in Vercel)
   and fill in the project URL, the publishable key and `HOST_EMAILS`.
5. **Run:** `npm install`, then `npm run dev`.

## Commands

| Command | Does |
| --- | --- |
| `npm run dev` | Local development server |
| `npm run build` | Production build |
| `npm test` | Tests for the wish slot logic |
| `npm run lint` | Lint |

## Notes

- Times are entered and shown in Singapore time.
- `HOST_EMAILS` is the list of people allowed to sign in as host. With it empty, nobody can.
- This Next.js version differs from older ones (`proxy.ts` replaces `middleware.ts`);
  see `AGENTS.md` before changing framework code.
