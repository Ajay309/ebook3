# Meta ad → Telegram channel → discounted course checkout

## How it works now
1. Meta ad click opens the Telegram channel directly.
2. The user joins the channel and sees the pinned message containing the
   coupon code and course checkout link.
3. The user applies the coupon on checkout and enrolls.

The bot webhook remains as a fallback for users who open the bot directly.
It verifies channel membership and sends the same coupon + checkout offer.

## 1. BotFather setup
1. Same bot token as before (`TELEGRAM_BOT_TOKEN`).
2. Bot must still be an **admin** of your channel (for `getChatMember`).
3. No `/setdomain` needed — there's no Login Widget in this version.

## 2. Register the webhook (one-time, after deploying)
```bash
curl -F "url=https://yourdomain.com/api/telegram-webhook" \
  https://api.telegram.org/bot<YOUR_BOT_TOKEN>/setWebhook
```
Check it any time with:
```bash
curl https://api.telegram.org/bot<YOUR_BOT_TOKEN>/getWebhookInfo
```

## 3. Configure the channel pinned message
In Telegram:
1. Open the channel as an admin.
2. Post a message containing the coupon code and checkout URL.
3. Pin that message so every new member sees it immediately.

Use the same values in your environment:
```
COURSE_CHECKOUT_URL=https://your-course-site.com/checkout
COURSE_COUPON_CODE=SKILL20
```

The course checkout URL can include `course_id`, for example:
`https://your-course-site.com/checkout?course_id=123`. The bot adds
`coupon_code=SKILL20` automatically. Create and activate the same coupon code
in the DTC Education coupon admin before using this flow.

## 4. Files
```
app/page.tsx                        → Meta ad landing page, direct channel CTA
app/api/telegram-webhook/route.ts   → bot fallback: /start + membership checks
lib/telegram-auth.ts                → isChannelMember() check
```

## 5. Env vars
```
TELEGRAM_BOT_TOKEN=...
TELEGRAM_CHANNEL_ID=...
NEXT_PUBLIC_TELEGRAM_CHANNEL_LINK=...
COURSE_CHECKOUT_URL=...
COURSE_COUPON_CODE=SKILL20
```
Set these in Vercel's dashboard too (Settings → Environment Variables),
not just `.env.local`.

## 6. Testing note
Like before, the webhook needs a public HTTPS URL — test on your actual
Vercel deployment (or a temporary ngrok tunnel registered as the webhook
URL), not on localhost.

## 7. Meta Pixel tracking
The landing page tracks `PageView` in `app/layout.tsx` and `Lead` when the
channel button is clicked.
