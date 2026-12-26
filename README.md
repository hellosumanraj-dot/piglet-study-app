# Piglet setup (Node.js chahiye)

1. Is folder mein: `npx wrangler login`
2. `npx wrangler d1 create piglet` chalao. Jo database_id mile, `wrangler.jsonc` mein PASTE_DATABASE_ID ki jagah daalo. (Agar wrangler config khud update karne ko pooche to No bolo.)
3. `npx wrangler d1 execute piglet --remote --file=schema.sql`
4. `npx wrangler deploy` chalao. Aapko URL milega, jaise https://piglet.NAAM.workers.dev
5. Google Cloud Console > OAuth consent screen set karo, phir Credentials > OAuth client ID > Web application.
   Authorized redirect URI: `https://piglet.NAAM.workers.dev/auth/callback`
6. Client ID `wrangler.jsonc` mein PASTE_CLIENT_ID ki jagah daalo.
7. `npx wrangler secret put GOOGLE_CLIENT_SECRET` (secret sirf yahin daalna, code mein nahi)
8. `npx wrangler deploy` dobara.

Consent screen "Testing" mode mein ho to sirf test users login kar sakte hain. Sabke liye "Publish app" karo.

## Data dekhna
- Feedback: `npx wrangler d1 execute piglet --remote --command "SELECT * FROM logs WHERE type='feedback' ORDER BY id DESC LIMIT 20"`
- Crashes: upar wale command mein type='error'
- App kitni baar khuli: type='open'
- Purana database wapas lana: `npx wrangler d1 time-travel restore piglet --timestamp=...`
.
