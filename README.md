# AFK Bot Minecraft 24/7

## Deploy gratis di Render
1. Buat database di upstash.com (Redis) -> salin REST URL & REST TOKEN.
2. Upload folder ini ke repo GitHub (.env dan data.json tidak ikut, sudah di .gitignore).
3. render.com -> New -> Blueprint -> pilih repo. Isi env: UPSTASH_*, PAY_INFO, GMAIL_*.
4. Setelah jadi, salin URL (https://afk-bot.onrender.com). Tambahkan URL itu di Google Cloud Console -> Credentials -> Client ID -> Authorized JavaScript origins.
5. uptimerobot.com -> HTTP monitor ke https://URL-KAMU/health tiap 5 menit (supaya tidak tidur).
6. Login pertama pakai tombol Google dengan email admin.

## VPS biasa
`cp .env.example .env`, isi, `npm install`, `pm2 start server.js`.

