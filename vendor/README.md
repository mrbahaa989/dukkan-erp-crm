# لوحة المورّد (ليك إنت بس)

ما تديش الفولدر ده لأي زبون.

على الـ VPS (Node 22 أو أحدث)، من فولدر المشروع:

```
PANEL_PASSWORD='كلمة سر طويلة' VENDOR_KEY_FILE=/root/vendor-ed25519.pem node vendor/panel.mjs
```

- اللوحة بتسمع على `127.0.0.1:4000`. حط قدامها HTTPS، مثلًا Caddy:
  `panel.yourdomain.com { reverse_proxy 127.0.0.1:4000 }`
- بياناتها في `vendor/data/panel.json`. خد منها نسخة احتياطية.
- لو المفتاح الخاص مش مطابق للمفتاح العام في `src/license.js`، اللوحة هترفض تشتغل وتطبع المفتاح العام بتاعك.
- في المحل: ضيف `FLEET_URL` و`FLEET_TOKEN` (في `shop.txt` للويندوز أو `deploy/.env.vps` للسيرفر).
  وضع «موبايل صاحب المحل» لسه ما بيبعتش للوحة.
