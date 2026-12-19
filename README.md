# SAFD Hydrant Map

Dark-themed public hydrant map for GTA V roleplay. Visitors can read and add hydrants. Authenticated users explicitly listed in `public.hydrant_admins` can update/delete records.

## 1. Configure Supabase

In Supabase SQL Editor, run `supabase.sql`. It is compatible with the table schema used in the initial setup (`code`, `zone`, `x`, `y`, `status`, `notes`).

In Project Settings > API Keys, copy the Project URL and the **Publishable** key (never use a `sb_secret_` key in the browser).

Create `.env` in the project root using `.env.example`:

```env
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

## 2. Create an administrator

In Supabase > Authentication > Users, create/invite the administrator user. Copy that user's UUID. In SQL Editor, run this statement with the real UUID:

```sql
insert into public.hydrant_admins (user_id)
values ('PASTE-AUTH-USER-UUID-HERE');
```

Do not make the admin table publicly readable or writable. The app uses Supabase email/password authentication and the `is_hydrant_admin()` database function; no shared admin password is embedded in the site.

## 3. Add the GTA V map image

Put a legally obtained, high-resolution GTA V map image at `public/gta-v-map.jpg`. The current app expects a single flat map image and uses image coordinates. For best alignment, use a full map image with no browser UI or borders. The image bounds in `src/main.jsx` currently assume 8579 x 5531 proportions; adjust `bounds` to match the actual image dimensions if different.

## 4. Run locally

```bash
npm install
npm run dev
```

## 5. Deploy

Push the project to a GitHub repository and import it into Vercel. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` as Vercel environment variables, then deploy. Share the Vercel URL with the server.

## Security notes

- The publishable key is intended for browser use; Row Level Security is the security boundary.
- Never expose Supabase secret/service-role keys.
- Public inserts are intentionally enabled. Consider adding CAPTCHA/rate limiting before wide public release to reduce spam.
- The map image is not bundled because a correctly licensed, full-resolution GTA V map asset must be supplied.
