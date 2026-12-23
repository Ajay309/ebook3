import { NextRequest, NextResponse } from "next/server";
import { redis } from "@/lib/redis";
import { isChannelMember } from "@/lib/telegram-auth";

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN!;
const WEBHOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET!;
const CHANNEL_LINK = process.env.NEXT_PUBLIC_TELEGRAM_CHANNEL_LINK!;
const COURSE_CHECKOUT_URL = process.env.COURSE_CHECKOUT_URL!;
const COURSE_COUPON_CODE = process.env.COURSE_COUPON_CODE ?? "SKILL20";
const TG_API = `https://api.telegram.org/bot${BOT_TOKEN}`;

const KNOWN_SOURCES = ["metaig", "metafb", "metaad", "organic"];
const SOURCE_TTL_SECONDS = 86400; // 24 hours
const JOINED_STATUSES = ["member", "administrator", "creator"];
const LEFT_STATUSES = ["left", "kicked"];

async function callTelegram(method: string, body: BodyInit, isJson = true) {
  const res = await fetch(`${TG_API}/${method}`, {
    method: "POST",
    headers: isJson ? { "Content-Type": "application/json" } : undefined,
    body,
  });
  const data = await res.json();
  if (!data.ok) {
    console.error(`[telegram:${method}] FAILED:`, JSON.stringify(data));
  } else {
    console.log(`[telegram:${method}] ok`);
  }
  return data;
}

async function sendMessage(chatId: number, text: string, replyMarkup?: object) {
  return callTelegram(
    "sendMessage",
    JSON.stringify({ chat_id: chatId, text, reply_markup: replyMarkup })
  );
}

async function answerCallback(callbackQueryId: string, text?: string, showAlert = false) {
  return callTelegram(
    "answerCallbackQuery",
    JSON.stringify({ callback_query_id: callbackQueryId, text, show_alert: showAlert })
  );
}

async function sendCourseOffer(chatId: number) {
  if (!COURSE_CHECKOUT_URL) {
    throw new Error("COURSE_CHECKOUT_URL is not configured");
  }

  const checkoutUrl = new URL(COURSE_CHECKOUT_URL);
  checkoutUrl.searchParams.set("coupon_code", COURSE_COUPON_CODE);

  return sendMessage(
    chatId,
    `Thanks for joining! 🎉\n\nUse coupon code ${COURSE_COUPON_CODE} at checkout to get your discount:\n${checkoutUrl.toString()}`,
    {
      inline_keyboard: [
        [{ text: "Open Course Checkout", url: checkoutUrl.toString() }],
      ],
    }
  );
}

async function recordSource(userId: number, rawTag: string) {
  const tag = KNOWN_SOURCES.includes(rawTag) ? rawTag : "direct";
  await redis.set(`source:${userId}`, tag, { ex: SOURCE_TTL_SECONDS });
}

// Idempotent and atomic: `nx: true` means only ONE caller can ever claim a user,
// even if chat_member and the button path fire at the same time.
async function recordJoinOnce(
  userId: number,
  firstName: string,
  username?: string
): Promise<boolean> {
  const tag = (await redis.get<string>(`source:${userId}`)) ?? "direct";

  const claimed = await redis.set(
    `counted:${userId}`,
    JSON.stringify({
      userId,
      firstName,
      username: username ?? null,
      source: tag,
      joinedAt: new Date().toISOString(),
    }),
    { nx: true }
  );
  if (!claimed) return false;

  await redis.incr("stats:total");
  await redis.incr(`stats:source:${tag}`);

  console.log(`[recordJoin] userId ${userId} | name: ${firstName} | source: ${tag}`);
  return true;
}

export async function POST(req: NextRequest) {
  // Only Telegram (with our secret) can hit this endpoint
  if (req.headers.get("x-telegram-bot-api-secret-token") !== WEBHOOK_SECRET) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  try {
    const update = await req.json();
    console.log("[webhook] update received:", JSON.stringify(update));

    // Someone opened the bot via the deep link
    if (update.message?.text?.startsWith("/start")) {
      const chatId = update.message.chat.id;
      const userId = update.message.from.id;
      const [, rawTag] = update.message.text.split(" ");

      if (rawTag) {
        await recordSource(userId, rawTag);
      }

      await sendMessage(
        chatId,
        "Welcome! Join our Telegram channel to get your course coupon code and checkout link.",
        {
          inline_keyboard: [
            [{ text: "📢 Join Channel", url: CHANNEL_LINK }],
            [{ text: "🎟️ Get Course Offer", callback_data: "get_course_offer" }],
          ],
        }
      );
      return NextResponse.json({ ok: true });
    }

    // Automatic delivery — fires the moment Telegram confirms they joined,
    // no button tap needed. Kept as the "no second step" primary path.
    if (update.chat_member) {
      const { old_chat_member, new_chat_member } = update.chat_member;
      const userId = new_chat_member.user.id;
      const firstName = new_chat_member.user.first_name ?? "Unknown";
      const username = new_chat_member.user.username;

      const justJoined =
        LEFT_STATUSES.includes(old_chat_member.status) &&
        JOINED_STATUSES.includes(new_chat_member.status);

      if (justJoined) {
        console.log(`[webhook] chat_member: user ${userId} (${firstName}) just joined`);
        const isNewJoin = await recordJoinOnce(userId, firstName, username);

        if (isNewJoin) {
          await sendCourseOffer(userId);
        }
      }
      return NextResponse.json({ ok: true });
    }

    // Manual course offer button — re-verifies real channel membership.
    if (update.callback_query) {
      const cb = update.callback_query;
      const chatId = cb.message.chat.id;
      const userId = cb.from.id;
      const firstName = cb.from.first_name ?? "Unknown";
      const username = cb.from.username;

      if (cb.data === "get_course_offer") {
        const member = await isChannelMember(userId);
        console.log(`[webhook] isChannelMember(${userId}) =`, member);

        if (member) {
          await answerCallback(cb.id, "Verified! Sending your course offer...");
          await sendCourseOffer(chatId);
          await recordJoinOnce(userId, firstName, username); // no-op if chat_member already counted them
        } else {
          await answerCallback(
            cb.id,
            "You haven't joined the channel yet. Please join first!",
            true
          );
        }
      }
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[webhook] CRASHED:", err);
    return NextResponse.json({ ok: true });
  }
}