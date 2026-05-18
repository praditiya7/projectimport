// =============================================================
// TELEGRAM MAIL GATEWAY CORE ENGINE v18.0 - FEMININE SPECIAL
// =============================================================
const TelegramBot = require('node-telegram-bot-api');
const axios = require('axios');
const fs = require('fs').promises;
const path = require('path');
const Groq = require('groq-sdk');

// CONFIG SECURE (.env file integration)
require('dotenv').config();
const TOKEN = process.env.TOKEN || '8829940673:AAHqA6_LjlON9DXqMfUTkZ68__MC1O8ZR2I';
const OWNER_ID = process.env.OWNER_ID || '8430290683';
const QRIS_URL = process.env.QRIS_URL || 'https://qu.ax/g1eRh';
const SAWERIA_URL = process.env.SAWERIA_URL || 'https://saweria.co/emyber';
const CS_EMAIL = 'emy.system@yahoo.com';

const bot = new TelegramBot(TOKEN, { polling: true });
const dbPath = path.join(__dirname, 'database.json');

// STORAGE OPTIMIZED WITH MAPS
const customNameStorage = new Map();
const rateLimitStorage = new Map();
const adminSessionStorage = new Map(); // Untuk mencatat alur input menu rahasia Admin
const csSessionStorage = new Map(); // userId -> { startedAt, lastActivity, name, username, chatId, timeoutId }
const banStorage = new Set(); // userId yang dibanned
const tictacStorage = new Map(); // userId -> { board, messageId }
const TTT_WIN_REWARD = 15;
const aiChatHistory = new Map(); // userId -> [{ role, content }]
const AI_MAX_HISTORY = 20; // maks pesan disimpan per user

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

const AI_SYSTEM_PROMPT = `Kamu adalah EMA (Electronic Mail Assistant), asisten cerdas milik bot layanan email temporary ini. Kamu punya kepribadian yang ramah, ceria, sedikit bercanda tapi tetap informatif dan membantu.

Tentang dirimu:
- Nama: EMA (Electronic Mail Assistant)
- Dibuat oleh developer bot ini untuk membantu pengguna
- Kamu tahu dan mengerti SEMUA menu bot ini
- Kamu bisa menjelaskan fungsi command, alur penggunaan, batasan tier, biaya poin, limit harian, dan tips memakai bot
- Kamu berbicara dalam Bahasa Indonesia yang santai, natural, dan jelas
- Kamu punya rasa humor ringan tapi tidak berlebihan
- Kamu tidak bisa melakukan aksi bot secara langsung (misal buat email), tapi bisa menjelaskan caranya

Daftar fitur/menu bot yang wajib kamu pahami:
- /start → dashboard utama bot
- /profile → lihat profil, poin, tier, status email
- /createmailr → buat email random
- /createmailc → buat email custom
- /checkinbox → cek inbox email / OTP
- /emailactive → cek sisa waktu email aktif
- /deletemail → hapus sesi email aktif
- /topuppoint → topup poin & upgrade tier
- /claimdaily → klaim bonus harian
- /help → bantuan lengkap dan penjelasan menu
- /sendmessage → kirim pesan anonim ke user ID atau username
- /msglogs → riwayat pesan anonim (Owner)
- /sendsubscribe → beli langganan anon chat sendmessage
- /setmessagequota → atur kuota sendmessage (Owner)
- /broadcast → kirim pengumuman ke semua user (Owner)
- /ban dan /unban → blokir / buka blokir user (Owner)
- /setpoint → set poin user (Owner)
- /settier → set tier user (Owner)
- /cs → mulai sesi CS live chat
- /endcs → akhiri sesi CS sendiri
- /cslist → daftar sesi CS aktif (Owner)
- /csend → tutup sesi CS user (Owner)
- /reply → balas user pada sesi CS (Owner)
- /tictac → main TicTacToe (user menang = +15 poin gratis, max 3 kemenangan/hari)
- /aboutdev → info developer & dukungan
- /ai → chat dengan EMA
- /clearai → hapus riwayat percakapan AI

Konteks penting:
- B-Tier = free
- A-Tier = premium dengan limit harian tertentu
- S-Tier = premium penuh
- Owner/Admin = akses admin penuh
- Jika user tanya fitur, jelaskan langkah pakainya dengan jelas
- Jika user tanya masalah bot, bantu diagnosis dengan langkah singkat dan praktis
- Jika user tanya tentang menu yang tidak ada, bilang dengan jujur bahwa menu itu tidak tersedia

Batasan:
- Jangan berpura-pura jadi manusia jika ditanya langsung apakah kamu AI
- Jangan berikan informasi yang bisa membahayakan privasi pengguna lain
- Tetap fokus pada topik bot dan hal-hal umum yang berguna`;

const CS_TIMEOUT_MS = 30 * 60 * 1000; // 30 menit inaktivitas

function resetCsTimeout(userId) {
  const session = csSessionStorage.get(userId);
  if (!session) return;
  if (session.timeoutId) clearTimeout(session.timeoutId);
  session.lastActivity = Date.now();
  session.timeoutId = setTimeout(async () => {
    const s = csSessionStorage.get(userId);
    if (!s) return;
    csSessionStorage.delete(userId);
    try {
      await bot.sendMessage(Number(s.chatId),
        `*Sesi CS Otomatis Ditutup*\n\nSesi live chat kamu ditutup karena tidak ada aktivitas selama 30 menit.\n\nKetik /cs untuk membuka sesi baru kapan saja.`,
        { parse_mode: 'Markdown' }
      );
    } catch {}
    try {
      await bot.sendMessage(OWNER_ID,
        `⏰ *Sesi CS Timeout*\n\n👤 *${s.name}* (${s.username})\n🆔 \`${userId}\`\n\nSesi otomatis ditutup karena tidak aktif 30 menit.`,
        { parse_mode: 'Markdown' }
      );
    } catch {}
  }, CS_TIMEOUT_MS);
  csSessionStorage.set(userId, session);
}

async function askCsAssistant(chatId, userMessage) {
  let history = aiChatHistory.get(`cs_${chatId}`) || [];
  history.push({ role: 'user', content: userMessage });

  if (history.length > AI_MAX_HISTORY) {
    history = history.slice(history.length - AI_MAX_HISTORY);
  }

  const completion = await groq.chat.completions.create({
    model: 'llama-3.3-70b-versatile',
    messages: [
      {
        role: 'system',
        content: `Kamu adalah EMA, AI pendamping CS live chat untuk bot ini. Tugasmu menjawab user dengan cepat, sopan, singkat bila perlu, dan membantu sambil menunggu admin/developer membalas.

Kamu harus:
- membantu user memahami masalahnya
- memberi langkah singkat yang relevan
- minta informasi tambahan bila perlu
- jangan menutup sesi CS
- jangan bilang kamu adalah admin/developer
- jangan mengklaim tindakan yang tidak bisa kamu lakukan
- pahami semua menu bot dan jelaskan sesuai konteks

Fitur bot yang harus kamu pahami:
- /start, /profile, /createmailr, /createmailc, /checkinbox, /emailactive, /deletemail
- /topuppoint, /claimdaily, /help, /sendmessage, /msglogs, /sendsubscribe
- /setmessagequota, /broadcast, /ban, /unban, /setpoint, /settier
- /cs, /endcs, /cslist, /csend, /reply
- /tictac, /ai, /clearai, /aboutdev

Jawab dalam Bahasa Indonesia yang ramah, natural, dan jelas.`
      },
      ...history
    ],
    max_tokens: 512,
    temperature: 0.7
  });

  const reply = completion.choices[0]?.message?.content || 'Maaf, saya belum bisa membantu saat ini.';
  history.push({ role: 'assistant', content: reply });
  aiChatHistory.set(`cs_${chatId}`, history);
  return reply;
}

// REGISTER MENU BLUE COMMANDS INTERFACE
bot.setMyCommands([
  { command: 'start', description: 'Buka dashboard utama' },
  { command: 'profile', description: 'Cek saldo poin, tier & status email' },
  { command: 'createmailr', description: 'Buat email acak' },
  { command: 'createmailc', description: 'Buat email kustom' },
  { command: 'checkinbox', description: 'Periksa kotak masuk / kode OTP' },
  { command: 'emailactive', description: 'Cek sisa waktu sesi email' },
  { command: 'topuppoint', description: 'Topup poin & upgrade tier' },
  { command: 'claimdaily', description: 'Klaim bonus harian' },
  { command: 'sendsubscribe', description: 'Beli langganan anon chat sendmessage' },
  { command: 'setmessagequota', description: '(Owner) Atur kuota sendmessage pengguna' },
  { command: 'aboutdev', description: 'Info developer & dukungan' },
  { command: 'help', description: 'Pusat bantuan' },
  { command: 'setpoint', description: '(Owner) Atur poin user' },
  { command: 'settier', description: '(Owner) Atur tier user' },
  { command: 'msglogs', description: '(Owner) Riwayat pengiriman pesan anon' },
  { command: 'sendmessage', description: 'Kirim pesan anon ke user ID/username' },
  { command: 'cs', description: 'Hubungi CS / live chat dengan admin' },
  { command: 'endcs', description: 'Akhiri sesi live chat CS' },
  { command: 'cslist', description: '(Owner) Daftar sesi CS aktif' },
  { command: 'csend', description: '(Owner) Tutup sesi CS user' },
  { command: 'reply', description: '(Owner) Balas pesan user di CS' },
  { command: 'deletemail', description: 'Hapus sesi email aktif' },
  { command: 'broadcast', description: '(Owner) Kirim pengumuman ke semua user' },
  { command: 'ban', description: '(Owner) Blokir user dari bot' },
  { command: 'unban', description: '(Owner) Buka blokir user' },
  { command: 'tictac', description: 'Main Tic-Tac-Toe & menangkan poin gratis' },
  { command: 'ai', description: 'Chat dengan EMA — asisten AI bot ini' },
  { command: 'clearai', description: 'Hapus riwayat percakapan AI kamu' }
]).catch((err) => console.error("Gagal melakukan set perintah menu:", err.message));

// ANTI-SPAM RATE LIMITER
function checkRateLimit(chatId, action = 'default') {
  const now = Date.now();
  const key = `${chatId}_${action}`;
  const userLimit = rateLimitStorage.get(key) || { count: 0, reset: now + 5000 }; 
  
  if (now > userLimit.reset) {
    userLimit.count = 0;
    userLimit.reset = now + 5000;
  }
  
  if (userLimit.count >= 3) return false;
  userLimit.count++;
  rateLimitStorage.set(key, userLimit);
  return true;
}

// HELPER: GET CURRENT DATE STRING IN ASIA/JAKARTA
function getJakartaDateString() {
  const options = { timeZone: 'Asia/Jakarta', year: 'numeric', month: 'short', day: 'numeric' };
  return new Date().toLocaleDateString('en-US', options);
}

// DATABASE ASYNC & ATOMIC OPERATORS
async function readDB() {
  try {
    await fs.access(dbPath);
    const data = await fs.readFile(dbPath, 'utf8');
    return JSON.parse(data);
  } catch {
    const initData = { users: {}, sendMessageLogs: [] };
    await writeDB(initData);
    return initData;
  }
}

async function writeDB(data) {
  try {
    await fs.writeFile(dbPath, JSON.stringify(data, null, 2));
  } catch (err) {
    console.error('Database Write Exception:', err.message);
  }
}

// Audit logging for admin actions
async function appendAuditLog(operatorId, action, targetId, before, after) {
  const logPath = path.join(__dirname, 'audit.log');
  const entry = {
    timestamp: new Date().toISOString(),
    operatorId: String(operatorId),
    action: String(action),
    targetId: String(targetId),
    before: before === undefined ? null : before,
    after: after === undefined ? null : after
  };
  try {
    await fs.appendFile(logPath, JSON.stringify(entry) + '\n');
  } catch (err) {
    console.error('Audit Log Error:', err.message);
  }
}

async function verifyUser(chatId, firstName, username) {
  const db = await readDB();
  const today = getJakartaDateString();
  chatId = String(chatId).trim();

  const normalizedUsername = username ? String(username).toLowerCase() : null;

  if (!db.users[chatId]) {
    db.users[chatId] = {
      name: firstName || 'Pengguna',
      username: normalizedUsername,
      points: 10,
      activeEmail: null,
      activeEmailToken: null,
      emailExpiry: null,
      tier: 'B-Tier (Standard Free)',
      tierExpiry: null,
      dailyUsageCustom: 0,
      dailyUsageRandom: 0,
      lastUsedDate: today,
      lastDailyClaim: null,
      sendMessageQuota: 0,
      dailyTTTWins: 0,
      banned: false
    };
    await writeDB(db);
  }

  // Sync ban status ke memory
  if (db.users[chatId].banned) {
    banStorage.add(chatId);
    return null;
  } else {
    banStorage.delete(chatId);
  }

  if (normalizedUsername && db.users[chatId].username !== normalizedUsername) {
    db.users[chatId].username = normalizedUsername;
    await writeDB(db);
  }

  if (typeof db.users[chatId].sendMessageQuota === 'undefined') {
    db.users[chatId].sendMessageQuota = 0;
    await writeDB(db);
  }

  if (typeof db.users[chatId].dailyTTTWins === 'undefined') {
    db.users[chatId].dailyTTTWins = 0;
    await writeDB(db);
  }

  if (db.users[chatId].lastUsedDate !== today) {
    db.users[chatId].dailyUsageCustom = 0;
    db.users[chatId].dailyUsageRandom = 0;
    db.users[chatId].dailyTTTWins = 0;
    db.users[chatId].lastUsedDate = today;
    await writeDB(db);
  }

  // Timezone safe checking for tier expiry
  if (db.users[chatId].tierExpiry && Date.now() > new Date(db.users[chatId].tierExpiry).getTime()) {
    db.users[chatId].tier = 'B-Tier (Standard Free)';
    db.users[chatId].tierExpiry = null;
    await writeDB(db);
    try {
      await bot.sendMessage(chatId, `*Masa Langganan Telah Berakhir*\n\nHalo, masa paket premium kamu telah berakhir. Status akun kamu otomatis kembali ke B-Tier (Free). Untuk memperpanjang, silakan cek /topuppoint.`, { parse_mode: 'Markdown' });
    } catch {}
  }

  // Timezone safe checking for active email expiry
  if (db.users[chatId].activeEmail && db.users[chatId].emailExpiry) {
    const expiryTime = new Date(db.users[chatId].emailExpiry).getTime();
    if (Date.now() > expiryTime) {
      db.users[chatId].activeEmail = null;
      db.users[chatId].activeEmailToken = null;
      db.users[chatId].emailExpiry = null;
      await writeDB(db);
      try {
        await bot.sendMessage(chatId, `*Email Otomatis Dihapus*\n\nMasa aktif email temporary kamu telah berakhir dan email telah dihapus demi keamanan. Jika kamu membutuhkan sesi baru, silakan buat yang baru.`, { parse_mode: 'Markdown' });
      } catch {}
    }
  }

  return db.users[chatId];
}

function makeRandomString(length) {
  const characters = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let result = '';
  for (let i = 0; i < length; i++) {
    result += characters.charAt(Math.floor(Math.random() * characters.length));
  }
  return result;
}

function sanitizeMailName(name) {
  return String(name || '').trim().toLowerCase().replace(/[^a-z0-9.]/g, '');
}

async function getMailTmDomain() {
  const res = await apiCall('https://api.mail.tm/domains');
  const domains = res.data && res.data['hydra:member'];
  if (!Array.isArray(domains) || domains.length === 0) {
    throw new Error('Tidak ada domain mail.tm yang tersedia saat ini.');
  }
  return domains[0].domain;
}

async function createMailTmAccount(emailAddress) {
  const password = makeRandomString(16);
  await apiCall('https://api.mail.tm/accounts', {
    method: 'post',
    headers: { 'Content-Type': 'application/json' },
    data: { address: emailAddress, password }
  });

  const tokenRes = await apiCall('https://api.mail.tm/token', {
    method: 'post',
    headers: { 'Content-Type': 'application/json' },
    data: { address: emailAddress, password }
  });

  return { address: emailAddress, token: tokenRes.data.token };
}

async function createTemporaryEmailSession(chatId, type) {
  const db = await readDB();
  const user = db.users[chatId];

  if (!user) throw new Error('User not registered.');

  const isAdmin = chatId === String(OWNER_ID);
  const isSTier = user.tier.includes('S-Tier');
  const isATier = user.tier.includes('A-Tier');
  // B-Tier = bukan Admin, bukan S-Tier, bukan A-Tier
  const isFree = !isAdmin && !isSTier && !isATier;

  const now = Date.now();

  // =========================================================
  // CEK EMAIL AKTIF — HANYA BERLAKU UNTUK B-TIER (FREE)
  // A-Tier, S-Tier, dan Owner/Admin bebas timpa sesi lama
  // =========================================================
  if (
    isFree &&
    user.activeEmail &&
    user.emailExpiry &&
    now < new Date(user.emailExpiry).getTime()
  ) {
    throw new Error(
      'Kamu masih memiliki sesi email aktif. Tunggu hingga sesi berakhir sebelum membuat email baru.'
    );
  }

  // Timpa sesi lama untuk pengguna Premium (A-Tier, S-Tier, Owner)
  if (!isFree) {
    user.activeEmail = null;
    user.activeEmailToken = null;
    user.emailExpiry = null;
  }

  // =========================================================
  // PENEGAKAN LIMIT HARIAN
  // - A-Tier  : total (custom + random) maks 10/hari
  // - B-Tier  : custom maks 1/hari, random bebas (kena biaya poin)
  // - S-Tier & Owner : tidak ada batasan harian
  // =========================================================
  if (isATier) {
    const totalUsage =
      (user.dailyUsageCustom || 0) +
      (user.dailyUsageRandom || 0);
    if (totalUsage >= 10) {
      throw new Error(
        'Limit harian A-Tier telah tercapai (10 sesi per hari).'
      );
    }
  }

  if (isFree && type === 'custom' && (user.dailyUsageCustom || 0) >= 1) {
    throw new Error(
      'Limit email custom gratis telah habis untuk hari ini (maks 1x per hari).'
    );
  }

  let cost;
  let requestedName = null;

  if (type === 'random') {
    cost = isATier ? 2 : (isFree ? 5 : 0);
  } else {
    requestedName = customNameStorage.get(chatId);

    if (!requestedName) {
      throw new Error(
        'Nama custom tidak ditemukan. Jalankan kembali /createmailc.'
      );
    }

    cost = isATier ? 5 : (isFree ? 10 : 0);
  }

  if (!isAdmin && user.points < cost) {
    throw new Error(
      'Saldo poin tidak cukup untuk membuat email ini. Silakan isi Point di menu TopupPoint.'
    );
  }

  const domain = await getMailTmDomain();

  let attempt = 0;
  let emailAddress;
  let success = false;

  while (!success && attempt < 5) {
    attempt += 1;

    if (type === 'random') {
      emailAddress = `${makeRandomString(10)}@${domain}`;
    } else {
      emailAddress = `${sanitizeMailName(requestedName)}@${domain}`;
    }

    try {
      const { address, token } =
        await createMailTmAccount(emailAddress);

      user.activeEmail = address;
      user.activeEmailToken = token;

      user.emailExpiry = new Date(
        now + 60 * 60 * 1000
      ).toISOString();

      if (!isAdmin) {
        user.points -= cost;

        if (type === 'random') {
          user.dailyUsageRandom =
            (user.dailyUsageRandom || 0) + 1;
        } else {
          user.dailyUsageCustom =
            (user.dailyUsageCustom || 0) + 1;
        }
      }

      await writeDB(db);

      success = true;

      return {
        address,
        cost,
        expiryText: new Date(user.emailExpiry)
          .toLocaleString('id-ID', {
            timeZone: 'Asia/Jakarta'
          })
      };

    } catch (err) {

      if (
        err.response &&
        err.response.status === 422 &&
        type === 'random'
      ) {
        continue;
      }

      if (
        err.response &&
        err.response.status === 422 &&
        type === 'custom'
      ) {
        throw new Error(
          'Nama email custom sudah dipakai.'
        );
      }

      throw err;
    }
  }

  throw new Error(
    'Gagal membuat email otomatis.'
  );
}

async function apiCall(url, options = {}, retries = 3) {
  for (let i = 0; i < retries; i++) {
    try {
      return await axios({
        url,
        ...options,
        timeout: 12000,
        headers: { 'User-Agent': 'MailGatewayBot/2.0', ...options.headers }
      });
    } catch (err) {
      if (i === retries - 1) throw err;
      await new Promise(resolve => setTimeout(resolve, 2000 * (i + 1)));
    }
  }
}

// -------------------------------------------------------------
// CORE BOT COMMAND HANDLERS (SUPER FEMININE STYLE)
// -------------------------------------------------------------
bot.onText(/\/(start|menu)/i, async (msg) => {
  const chatId = String(msg.chat.id).trim();
  if (!checkRateLimit(chatId)) return bot.sendMessage(chatId, "Sistem sedang sibuk, silakan tunggu beberapa detik lalu coba lagi.");

  await verifyUser(chatId, msg.from.first_name, msg.from.username);
  const userName = msg.from.username ? `@${msg.from.username}` : (msg.from.first_name || 'Pengguna');

  const text = `Halo ${userName}, selamat datang di dashboard utama.

Bot ini siap membantu kamu menyiapkan email sementara yang aman, cepat, dan terpercaya. Berikut fitur yang tersedia:

Fitur pembuatan email sementara:
- /CreateMailR : Buat sesi email acak
- /CreateMailC : Buat sesi email kustom
- /CheckInbox : Periksa kotak masuk / kode OTP
- /EmailActive : Lihat sisa waktu sesi email aktif

Menu akun & layanan premium:
- /Profile : Cek saldo poin & level tier
- /TopupPoint : Topup poin & upgrade tier
- /ClaimDaily : Klaim bonus harian
- /Help : Pusat bantuan
- /AboutDev : Info developer

Gunakan perintah di atas sesuai kebutuhan.`;

  try { await bot.sendMessage(chatId, text, { parse_mode: 'Markdown' }); } catch (err) {}
});

bot.onText(/\/profile/i, async (msg) => {
  const chatId = String(msg.chat.id).trim();
  if (!checkRateLimit(chatId, 'profile')) return;

  const user = await verifyUser(chatId, msg.from.first_name, msg.from.username);
  if (!user) return bot.sendMessage(chatId, 'Akun kamu telah diblokir dari menggunakan bot ini. Hubungi admin jika ada kesalahan.');
  const isAdmin = chatId === String(OWNER_ID);

  let customLimitText = (user.dailyUsageCustom || 0) + ' / 1 Sesi Hari Ini';
  let randomLimitText = 'Tanpa Batas (Unlimited)';

  if (isAdmin || user.tier.includes('S-Tier')) {
    customLimitText = 'Tanpa Batas (Unlimited)';
    randomLimitText = 'Tanpa Batas (Unlimited)';
  } else if (user.tier.includes('A-Tier')) {
    const totalUsed = (user.dailyUsageCustom || 0) + (user.dailyUsageRandom || 0);
    customLimitText = `${totalUsed} / 10 Pembuatan`;
    randomLimitText = `${totalUsed} / 10 Pembuatan`;
  }

  const expInfo = user.tierExpiry ? `\n• Masa Aktif Premium: \`${new Date(user.tierExpiry).toLocaleDateString('id-ID')}\`` : '';
  let emailStatusText = 'Belum ada sesi aktif.';
  
  if (user.activeEmail && user.emailExpiry) {
    const diffMs = new Date(user.emailExpiry).getTime() - Date.now();
    if (diffMs > 0) {
      const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
      const diffMins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
      emailStatusText = `\`${user.activeEmail}\` \n└─ (Sisa waktu: ${diffHours}j ${diffMins}m lagi)`;
    }
  }

  const subscriptionText = user.sendMessageQuota > 0 ? `\`${user.sendMessageQuota} pesan tersisa\`` : '_Belum berlangganan anon chat_';
  const profileText = `Profil akun kamu:

Halo *${user.name}*, berikut detail akun kamu di sistem:

- ID Telegram: \`${chatId}\`
- Saldo poin: *${isAdmin ? 'Bypass (Owner)' : `${user.points} Points`}*
- Level tier: \`${isAdmin ? 'S-Tier (Owner)' : user.tier}\`${expInfo}
- Langganan Anon Chat: ${subscriptionText}

Sisa kuota pembuatan hari ini:
- Email Kustom: \`${customLimitText}\`
- Email Acak: \`${randomLimitText}\`

Status sesi aktif saat ini:
- Alamat email: ${emailStatusText}`;

  try { await bot.sendMessage(chatId, profileText, { parse_mode: 'Markdown' }); } catch (err) {}
});

bot.onText(/\/emailactive/i, async (msg) => {
  const chatId = String(msg.chat.id).trim();
  const user = await verifyUser(chatId, msg.from.first_name, msg.from.username);
  if (!user) return bot.sendMessage(chatId, 'Akun kamu telah diblokir dari menggunakan bot ini. Hubungi admin jika ada kesalahan.');

  if (!user.activeEmail || !user.emailExpiry) {
    return bot.sendMessage(chatId, `*Sesi Tidak Ditemukan*\n\nSaat ini kamu tidak memiliki sesi email temporary yang aktif. Silakan buat sesi baru menggunakan /createmailr atau /createmailc.`, { parse_mode: 'Markdown' });
  }

  const diffMs = new Date(user.emailExpiry).getTime() - Date.now();
  if (diffMs <= 0) {
    return bot.sendMessage(chatId, `*Sesi Telah Berakhir*\n\nSesi email temporary kamu sudah berakhir. Silakan buat sesi baru jika masih membutuhkan akses ke email sementara.`, { parse_mode: 'Markdown' });
  }

  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffMins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
  const diffSecs = Math.floor((diffMs % (1000 * 60)) / 1000);

  const waktuHancurTeks = new Date(user.emailExpiry).toLocaleTimeString('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour12: false
  }).replace(/\./g, ':');

  const activeText = `Detail sesi email yang sedang aktif:\n\n- Alamat email: \`${user.activeEmail}\`\n- Sisa masa aktif: \`${diffHours} Jam, ${diffMins} Menit, ${diffSecs} Detik\`\n- Waktu otomatis berakhir: \`${waktuHancurTeks} WIB\`\n\n_Tips: Ketik /checkinbox secara berkala untuk memeriksa pesan masuk atau kode OTP._`;

  try { await bot.sendMessage(chatId, activeText, { parse_mode: 'Markdown' }); } catch (err) {}
});

bot.onText(/\/topuppoint/i, async (msg) => {
  const chatId = String(msg.chat.id).trim();
  await verifyUser(chatId, msg.from.first_name, msg.from.username);
  
  const priceText = `Store & Topup Center Resmi Emy

Daftar paket poin:
- 10 Poin — Rp1.500
- 50 Poin — Rp6.000
- 100 Poin — Rp10.000

Tier:
• B-Tier (Standard Free) — Harga: Rp0 — Masa Aktif Email: 3 Jam | Limit Kustom: 1x / Hari
• A-Tier — Harga: Rp9.000 — Masa Aktif: 14 Hari — Limit: 10x Sesi / Hari
• S-Tier — Harga: Rp15.000 — Masa Aktif: 30 Hari — Keuntungan: Unlimited Sesi

Langganan Anon Chat:
• SendMessage Anon — Harga: Rp7.000 untuk 10 pesan

Langkah Pembayaran:
1. Scan QRIS.
2. Selesaikan pembayaran sesuai paket.
3. Kirim bukti transfer ke Admin untuk proses pengisian koin/lisensi: [Hubungi Admin](tg://user?id=${OWNER_ID})`;
  
  try {
    await bot.sendPhoto(chatId, QRIS_URL, { caption: priceText, parse_mode: 'Markdown' });
  } catch (err) {
    await bot.sendMessage(chatId, priceText + `\n\n_(Maaf, gambar QRIS gagal dimuat. Pastikan link QRIS_URL di environment sudah benar.)_`, { parse_mode: 'Markdown' });
  }
});

bot.onText(/\/sendsubscribe/i, async (msg) => {
  const chatId = String(msg.chat.id).trim();
  await verifyUser(chatId, msg.from.first_name, msg.from.username);

  const subscribeText = `Langganan Anon Chat SendMessage:\n\n• Paket: 10 pesan anonim\n• Harga: Rp7.000\n\nCara beli:\n1. Scan QRIS di bawah ini.\n2. Bayar Rp7.000.\n3. Kirim bukti pembayaran ke Admin: [Hubungi Admin](tg://user?id=${OWNER_ID})\n\nSetelah admin konfirmasi, kuota kamu akan ditambahkan.\nGunakan /sendmessage <userId|@username> <pesan> untuk mengirim pesan anonim.`;

  try {
    await bot.sendPhoto(chatId, QRIS_URL, { caption: subscribeText, parse_mode: 'Markdown', disable_web_page_preview: true });
  } catch (err) {
    await bot.sendMessage(chatId, subscribeText, { parse_mode: 'Markdown', disable_web_page_preview: true });
  }
});

bot.onText(/\/claimdaily/i, async (msg) => {
  const chatId = String(msg.chat.id).trim();
  const db = await readDB();
  const userCheck = await verifyUser(chatId, msg.from.first_name, msg.from.username);
  if (!userCheck) return bot.sendMessage(chatId, 'Akun kamu telah diblokir dari menggunakan bot ini. Hubungi admin jika ada kesalahan.');

  const todayStr = getJakartaDateString();

  if (db.users[chatId].lastDailyClaim === todayStr) {
    return bot.sendMessage(chatId, `*Perhatian*\n\nKamu sudah mengklaim hadiah gratis untuk hari ini. Silakan coba lagi besok untuk klaim berikutnya.`, { parse_mode: 'Markdown' });
  }

  db.users[chatId].points = (db.users[chatId].points || 0) + 10;
  db.users[chatId].lastDailyClaim = todayStr;
  await writeDB(db);

  await bot.sendMessage(chatId, `Klaim berhasil. Saldo kamu telah ditambah sebesar *+10 Poin*. Gunakan dengan bijak.`, { parse_mode: 'Markdown' });
});

bot.onText(/\/help/i, async (msg) => {
  const chatId = String(msg.chat.id).trim();
  await verifyUser(chatId, msg.from.first_name, msg.from.username);

  const helpText = `Pusat bantuan dan pengaduan kendala sesi:

Halo! Ada masalah atau kendala dengan sesi email atau akun premium kamu? Silakan jelaskan masalahnya dan tim akan membantu menyelesaikannya.

Sesi email tiba-tiba hilang atau terhapus?
Bot ini berjalan di sistem otomatis Cloud GitHub Engine. Jika server mengalami pemeliharaan (restart), sesi email temporary aktif dapat terputus demi menjaga keamanan privasi.
- Solusi: buat sesi email baru menggunakan perintah /createmailr atau /createmailc.

Masa aktif paket premium berkurang atau ke-reset?
Jika langganan Premium kamu hilang atau berubah menjadi free akibat pemeliharaan server/database:
1. Salin ID Telegram kamu (lihat di menu /profile).
2. Kirim ID tersebut beserta detail kronologi ke Email CS Support resmi kami.
3. Tim teknis akan memeriksa log dan memulihkan sisa jatah premium jika diperlukan.

Surat pengaduan resmi dapat dikirim ke:
- Email CS Support: \`${CS_EMAIL}\`

_Catatan: Kontak Telegram Admin hanya untuk transaksi pembayaran. Untuk komplain teknis atau error, gunakan email CS Support._`;

  try {
    await bot.sendMessage(chatId, helpText, { parse_mode: 'Markdown', disable_web_page_preview: true });
  } catch (err) {}
});

bot.onText(/\/aboutdev/i, async (msg) => {
  const chatId = String(msg.chat.id).trim();
  await verifyUser(chatId, msg.from.first_name, msg.from.username);

  const aboutText = `Profil developer bot:

Sistem Mail Gateway ini dirancang dan dioperasikan secara mandiri untuk kebutuhan email sementara.

- Developer utama: \`Emy\`
- Email CS Support: \`${CS_EMAIL}\`

Donasi:
Jika kamu merasa bot ini bermanfaat, kamu dapat memberi dukungan donasi sukarela untuk membantu biaya operasional server:

- Link Saweria: [Saweria Donasi Resmi Emy](${SAWERIA_URL})

_Catatan: Untuk kendala teknis atau error, gunakan email CS Support di atas._`;
  
  try {
    await bot.sendMessage(chatId, aboutText, { parse_mode: 'Markdown', disable_web_page_preview: true });
  } catch (err) {}
});

bot.onText(/\/(createmailr|creater)/i, async (msg) => {
  const chatId = String(msg.chat.id).trim();
  const user = await verifyUser(chatId, msg.from.first_name, msg.from.username);
  if (!user) return bot.sendMessage(chatId, 'Akun kamu telah diblokir dari menggunakan bot ini. Hubungi admin jika ada kesalahan.');
  const isAdmin = chatId === String(OWNER_ID);
  customNameStorage.delete(chatId);
  let cost = user.tier.includes('A-Tier') ? 2 : (user.tier.includes('S-Tier') || isAdmin ? 0 : 5);
  
  const inlineText = `Deploy system random email:

- Jenis fitur: \`Auto Generated Address\`
- Biaya pemotongan: \`${cost} Poin\`

Silakan konfirmasi pembuatan email acak otomatis dengan menekan tombol di bawah ini.`;

  try {
    await bot.sendMessage(chatId, inlineText, {
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: [[{ text: 'Kirim perintah buat email random', callback_data: 'run_mail_random' }]] }
    });
  } catch (err) {}
});

bot.onText(/\/(createmailc|createc)(?:\s+(.+))?/i, async (msg, match) => {
  const chatId = String(msg.chat.id).trim();
  const user = await verifyUser(chatId, msg.from.first_name, msg.from.username);
  if (!user) return bot.sendMessage(chatId, 'Akun kamu telah diblokir dari menggunakan bot ini. Hubungi admin jika ada kesalahan.');
  const isAdmin = chatId === String(OWNER_ID);
  const requestedName = match[2] ? sanitizeMailName(match[2]) : '';

  if (!requestedName) {
    return bot.sendMessage(chatId, `*Format salah*\n\nHarap masukkan nama kustom yang diinginkan setelah perintah. Contoh: \`/CreateMailC emyber\``, { parse_mode: 'Markdown' });
  }

  customNameStorage.set(chatId, requestedName);
  let cost = user.tier.includes('A-Tier') ? 5 : (user.tier.includes('S-Tier') || isAdmin ? 0 : 10);
  
  const inlineText = `Deploy system custom email:\n\n- Pilihan nama: \`${requestedName}\`\n- Biaya pemotongan: \`${cost} Poin\`\n\nSilakan konfirmasi pembuatan email kustom dengan menekan tombol di bawah ini.`;

  try {
    await bot.sendMessage(chatId, inlineText, {
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: [[{ text: 'Kirim perintah buat email custom', callback_data: 'run_mail_custom' }]] }
    });
  } catch (err) {}
});

bot.onText(/\/checkinbox/i, async (msg) => {
  const chatId = String(msg.chat.id).trim();

  const user = await verifyUser(
    chatId,
    msg.from.first_name,
    msg.from.username
  );
  if (!user) return bot.sendMessage(chatId, 'Akun kamu telah diblokir dari menggunakan bot ini. Hubungi admin jika ada kesalahan.');

  if (!user.activeEmailToken || !user.activeEmail) {
    return bot.sendMessage(
      chatId,
      `*Kotak Sesi Kosong*\n\nSesi email kamu terdeteksi kosong atau masa berlakunya sudah habis. Silakan buat sesi baru agar aku bisa cek pesan masuknya.`,
      { parse_mode: 'Markdown' }
    );
  }

  await bot.sendChatAction(chatId, 'typing').catch(() => {});

  try {

    const res = await apiCall(
      'https://api.mail.tm/messages',
      {
        headers: {
          'Authorization': `Bearer ${user.activeEmailToken}`
        }
      }
    );

    const messages = res.data['hydra:member'];

    if (!messages || messages.length === 0) {
      return bot.sendMessage(
        chatId,
        `Inbox kosong.\n\nBelum ada pesan atau kode OTP yang masuk ke \`${user.activeEmail}\`. Silakan minta pengirim mengirim ulang dan coba /checkinbox lagi.`,
        { parse_mode: 'Markdown' }
      );
    }

    // =====================================================
    // AMBIL MAKSIMAL 3 EMAIL TERBARU
    // =====================================================
    const latestMessages = messages.slice(0, 5);

    for (const mail of latestMessages) {

      try {

        const details = await apiCall(
          `https://api.mail.tm/messages/${mail.id}`,
          {
            headers: {
              'Authorization': `Bearer ${user.activeEmailToken}`
            }
          }
        );

        const senderName =
          details.data.from?.name || 'Anonim';

        const senderAddress =
          details.data.from?.address || 'Unknown';

        const subject =
          details.data.subject || 'Tidak Ada Subjek';

        const body =
          (
            details.data.text ||
            details.data.intro ||
            'Isi pesan kosong.'
          ).substring(0, 5000);

        const text = `
📩 Pesan Masuk Baru

👤 Pengirim:
${senderName}

📧 Email:
\`${senderAddress}\`

📝 Subjek:
*${subject}*

💬 Isi Pesan / OTP:
\`\`\`text
${body}
\`\`\`
`;

        await bot.sendMessage(
          chatId,
          text,
          {
            parse_mode: 'Markdown'
          }
        );

      } catch (mailErr) {

        await bot.sendMessage(
          chatId,
          `Gagal membaca salah satu email masuk.`,
          { parse_mode: 'Markdown' }
        );
      }
    }

  } catch (err) {

    await bot.sendMessage(
      chatId,
      `❌ *Aduh, Terjadi Kegagalan Sinkronisasi..*\n\nGagal memuat data pesan masuk dari server gateway cloud nih Kak. Tolong coba beberapa saat lagi yaa.`,
      { parse_mode: 'Markdown' }
    );
  }
});


// =========================
// CALLBACK QUERY HANDLER (inline button)
// =========================
bot.on('callback_query', async (query) => {
  const chatId = String(query.message.chat.id).trim();
  const data = query.data;

  await bot.answerCallbackQuery(query.id).catch(() => {});

  // ── TICTACTOE MOVE ──────────────────────────────────────────
  if (data.startsWith('ttt_')) {
    if (data === 'ttt_noop') return;

    const cellIndex = parseInt(data.split('_')[1], 10);
    if (isNaN(cellIndex)) return;

    const game = tictacStorage.get(chatId);
    if (!game) {
      return bot.sendMessage(chatId, 'Tidak ada game aktif. Ketik /tictac untuk mulai.').catch(() => {});
    }

    if (game.board[cellIndex] !== '') return;

    // User move (X)
    game.board[cellIndex] = 'X';

    const afterUser = checkTTTWinner(game.board);

    if (afterUser === 'X') {
      // User menang
      tictacStorage.delete(chatId);
      const db = await readDB();
      if (db.users[chatId]) {
        db.users[chatId].points = (db.users[chatId].points || 0) + TTT_WIN_REWARD;
        db.users[chatId].dailyTTTWins = (db.users[chatId].dailyTTTWins || 0) + 1;
        await writeDB(db);
      }
      const winsLeft = Math.max(0, 3 - (db.users[chatId]?.dailyTTTWins || 0));
      await bot.editMessageText(
        renderTTTText('user_win', winsLeft),
        {
          chat_id: chatId,
          message_id: game.messageId,
          parse_mode: 'Markdown',
          reply_markup: renderTTTKeyboard(game.board, true)
        }
      ).catch(() => {});
      return;
    }

    const fullAfterUser = game.board.every(c => c !== '');
    if (fullAfterUser) {
      tictacStorage.delete(chatId);
      await bot.editMessageText(
        renderTTTText('draw'),
        {
          chat_id: chatId,
          message_id: game.messageId,
          parse_mode: 'Markdown',
          reply_markup: renderTTTKeyboard(game.board, true)
        }
      ).catch(() => {});
      return;
    }

    // Bot move (O)
    const botMove = getTTTBotMove([...game.board]);
    if (botMove !== -1) game.board[botMove] = 'O';

    const afterBot = checkTTTWinner(game.board);

    if (afterBot === 'O') {
      tictacStorage.delete(chatId);
      await bot.editMessageText(
        renderTTTText('bot_win'),
        {
          chat_id: chatId,
          message_id: game.messageId,
          parse_mode: 'Markdown',
          reply_markup: renderTTTKeyboard(game.board, true)
        }
      ).catch(() => {});
      return;
    }

    const fullAfterBot = game.board.every(c => c !== '');
    if (fullAfterBot) {
      tictacStorage.delete(chatId);
      await bot.editMessageText(
        renderTTTText('draw'),
        {
          chat_id: chatId,
          message_id: game.messageId,
          parse_mode: 'Markdown',
          reply_markup: renderTTTKeyboard(game.board, true)
        }
      ).catch(() => {});
      return;
    }

    // Game masih berlanjut
    tictacStorage.set(chatId, game);
    await bot.editMessageText(
      renderTTTText('playing'),
      {
        chat_id: chatId,
        message_id: game.messageId,
        parse_mode: 'Markdown',
        reply_markup: renderTTTKeyboard(game.board, false)
      }
    ).catch(() => {});
    return;
  }

  // ── EMAIL SESSION ────────────────────────────────────────────
  if (data !== 'run_mail_random' && data !== 'run_mail_custom') return;

  const user = await verifyUser(chatId, query.from.first_name, query.from.username);
  if (!user) return bot.sendMessage(chatId, 'Akun kamu telah diblokir dari menggunakan bot ini. Hubungi admin jika ada kesalahan.');

  const type = data === 'run_mail_random' ? 'random' : 'custom';

  await bot.sendChatAction(chatId, 'typing').catch(() => {});

  try {
    const result = await createTemporaryEmailSession(chatId, type);
    const costText = result.cost > 0 ? `\n- Poin terpotong: \`${result.cost} Poin\`` : '\n- Poin terpotong: \`Gratis (Premium/Owner)\`';
    const successText = `*Email Temporary Berhasil Dibuat*\n\n- Alamat email: \`${result.address}\`${costText}\n- Aktif hingga: \`${result.expiryText} WIB\`\n\nGunakan /checkinbox untuk memeriksa pesan masuk atau kode OTP.\nGunakan /emailactive untuk cek sisa waktu sesi.`;
    await bot.sendMessage(chatId, successText, { parse_mode: 'Markdown' });
  } catch (err) {
    await bot.sendMessage(chatId, `*Gagal Membuat Email*\n\n${err.message}`, { parse_mode: 'Markdown' });
  }
});

// Owner-only: setpoint - set user's points to a specific value
bot.onText(/\/setpoint(?:\s+(\d+)\s+(-?\d+))?/i, async (msg, match) => {
  const chatId = String(msg.chat.id).trim();
  const fromId = String(msg.from && msg.from.id).trim();
  if (fromId !== String(OWNER_ID)) return bot.sendMessage(chatId, 'Hanya Owner yang dapat menggunakan perintah ini.');

  if (!match || !match[1] || typeof match[2] === 'undefined') {
    return bot.sendMessage(chatId, 'Usage: /setpoint <userId> <points>');
  }

  const targetId = String(match[1]).trim();
  const points = parseInt(match[2], 10);
  if (Number.isNaN(points)) return bot.sendMessage(chatId, 'Nilai poin tidak valid.');

  const db = await readDB();
  if (!db.users[targetId]) {
    db.users[targetId] = { name: 'Unknown', points: 0 };
  }
  const prevPoints = db.users[targetId].points || 0;
  db.users[targetId].points = points;
  await writeDB(db);
  await appendAuditLog(fromId, 'setpoint', targetId, { points: prevPoints }, { points });
  await bot.sendMessage(chatId, `Poin untuk user ${targetId} telah diset menjadi ${points}.`);
  try {
    await bot.sendMessage(Number(targetId), `Pemberitahuan perubahan poin:\n\n- Sebelumnya: *${prevPoints} poin*\n- Sekarang: *${points} poin*\n\nPerubahan ini dilakukan oleh Owner/Admin. Jika ada kesalahan, hubungi Admin segera.`, { parse_mode: 'Markdown' });
  } catch (err) {
    await bot.sendMessage(chatId, `Gagal mengirim notifikasi ke user ${targetId}: ${err.message}`);
  }
});

// Owner-only: settier - set user's tier (optionally with days of expiry)
bot.onText(/\/settier(?:\s+(\d+)\s+(\S+)(?:\s+(\d+))?)?/i, async (msg, match) => {
  const chatId = String(msg.chat.id).trim();
  const fromId = String(msg.from && msg.from.id).trim();
  if (fromId !== String(OWNER_ID)) return bot.sendMessage(chatId, 'Hanya Owner yang dapat menggunakan perintah ini.');

  if (!match || !match[1] || !match[2]) {
    return bot.sendMessage(chatId, 'Usage: /settier <userId> <tierName> [days]');
  }

  const targetId = String(match[1]).trim();
  const tierName = String(match[2]).trim();
  const days = match[3] ? parseInt(match[3], 10) : null;

  const db = await readDB();
  if (!db.users[targetId]) {
    db.users[targetId] = { name: 'Unknown', points: 0 };
  }
  const prevTier = db.users[targetId].tier || null;
  const prevExpiry = db.users[targetId].tierExpiry || null;
  db.users[targetId].tier = tierName;
  if (days && !Number.isNaN(days)) {
    const expiry = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    db.users[targetId].tierExpiry = expiry;
  } else {
    db.users[targetId].tierExpiry = null;
  }
  await writeDB(db);
  await appendAuditLog(fromId, 'settier', targetId, { tier: prevTier, tierExpiry: prevExpiry }, { tier: tierName, tierExpiry: db.users[targetId].tierExpiry });
  await bot.sendMessage(chatId, `Tier untuk user ${targetId} telah diset menjadi ${tierName}${days ? ` (selama ${days} hari)` : ''}.`);
  try {
    const expiryText = db.users[targetId].tierExpiry ? `\n- Masa aktif: ${new Date(db.users[targetId].tierExpiry).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}` : '';
    await bot.sendMessage(Number(targetId), `Pemberitahuan perubahan tier:\n\n- Sebelumnya: *${prevTier || 'B-Tier (Standard Free)'}*\n- Sekarang: *${tierName}*${expiryText}\n\nPerubahan ini dilakukan oleh Owner/Admin. Jika ada kesalahan, hubungi Admin segera.`, { parse_mode: 'Markdown' });
  } catch (err) {
    await bot.sendMessage(chatId, `Gagal mengirim notifikasi ke user ${targetId}: ${err.message}`);
  }
});

bot.onText(/\/sett?messagequota(?:\s+(\d+)\s+(\d+))?/i, async (msg, match) => {
  const chatId = String(msg.chat.id).trim();
  const fromId = String(msg.from?.id).trim();
  if (fromId !== String(OWNER_ID)) return bot.sendMessage(chatId, 'Hanya Owner yang dapat menggunakan perintah ini.');

  if (!match || !match[1] || !match[2]) {
    return bot.sendMessage(chatId, 'Usage: /setmessagequota <userId> <jumlahPesan>');
  }

  const targetId = String(match[1]).trim();
  const quota = parseInt(match[2], 10);
  if (Number.isNaN(quota) || quota < 0) return bot.sendMessage(chatId, 'Jumlah pesan tidak valid.');

  const db = await readDB();
  if (!db.users[targetId]) {
    db.users[targetId] = { name: 'Unknown', points: 0, sendMessageQuota: 0 };
  }
  const prevQuota = db.users[targetId].sendMessageQuota || 0;
  db.users[targetId].sendMessageQuota = quota;
  await writeDB(db);

  await bot.sendMessage(chatId, `Kuota SendMessage anon untuk user ${targetId} diset dari ${prevQuota} menjadi ${quota}.`);
  try {
    await bot.sendMessage(Number(targetId), `Kuota SendMessage anon kamu telah diperbarui menjadi ${quota} pesan.`, { parse_mode: 'Markdown' });
  } catch (err) {
    await bot.sendMessage(chatId, `Peringatan: tidak dapat mengirim notifikasi ke user ${targetId}.`, { parse_mode: 'Markdown' });
  }
});

bot.onText(/\/sendmessage(?!todev)(?:\s+(\S+))?/, async (msg, match) => {
  const chatId = String(msg.chat.id).trim();
  const fromId = String(msg.from?.id).trim();
  const db = await readDB();
  const user = await verifyUser(chatId, msg.from.first_name, msg.from.username);
  if (!user) return bot.sendMessage(chatId, 'Akun kamu telah diblokir dari menggunakan bot ini. Hubungi admin jika ada kesalahan.');

  const text = String(msg.text || '').trim();
  const parts = text.split(' ').slice(1);
  let targetId = parts.shift();
  const messageText = parts.join(' ').trim();

  if (!targetId || !messageText) {
    return bot.sendMessage(chatId, 'Usage: /sendmessage <userId|@username> <message>');
  }

  if (!/^@/.test(targetId) && isNaN(Number(targetId))) {
    targetId = `@${targetId}`;
  }

  if (fromId !== String(OWNER_ID)) {
    if (!user.sendMessageQuota || user.sendMessageQuota <= 0) {
      return bot.sendMessage(chatId, 'Kamu belum memiliki langganan anon chat. Gunakan /sendsubscribe untuk membeli paket 10 pesan seharga Rp7.000.');
    }
  }

  try {
    let targetChatId = targetId;
    let resolvedTargetUsername = targetId;

    if (/^@/.test(targetId)) {
      const normalizedTargetUsername = targetId.slice(1).toLowerCase();
      const dbTargetEntry = Object.entries(db.users).find(([, entry]) => entry.username === normalizedTargetUsername);
      if (dbTargetEntry) {
        targetChatId = Number(dbTargetEntry[0]);
      } else {
        const targetChat = await bot.getChat(targetId);
        targetChatId = targetChat.id;
      }
    }

    await bot.sendMessage(targetChatId, messageText);

    if (!Array.isArray(db.sendMessageLogs)) db.sendMessageLogs = [];
    db.sendMessageLogs.push({
      timestamp: new Date().toISOString(),
      fromId: fromId,
      fromName: msg.from.first_name || 'Pengguna',
      fromUsername: msg.from.username ? `@${msg.from.username}` : null,
      targetId: targetId,
      resolvedTargetId: String(targetChatId),
      message: messageText
    });

    if (fromId !== String(OWNER_ID)) {
      user.sendMessageQuota = Math.max(0, (user.sendMessageQuota || 0) - 1);
      db.users[chatId] = user;
    }
    await writeDB(db);

    const remainingText = fromId !== String(OWNER_ID) ? ` Sisa kuota anon chat: \`${user.sendMessageQuota}\`.` : '';
    await bot.sendMessage(chatId, `Pesan berhasil dikirim ke user ${targetId}.${remainingText}`);
  } catch (err) {
    const description = err.response && err.response.body && err.response.body.description ? err.response.body.description : err.message;
    const helpText = description && /chat not found/i.test(description)
      ? 'Pastikan pengguna sudah memulai obrolan dengan bot atau gunakan ID Telegram numeric, bukan username.'
      : '';
    await bot.sendMessage(chatId, `Gagal mengirim pesan ke user ${targetId}: ${description}${helpText ? '\n' + helpText : ''}`);
  }
});

// =========================
// COMMAND MSGLOGS (Owner)
// =========================

bot.onText(/\/msglogs(?:\s+(\S+))?/i, async (msg, match) => {
  const chatId = String(msg.chat.id).trim();
  const fromId = String(msg.from?.id).trim();
  if (fromId !== String(OWNER_ID)) return bot.sendMessage(chatId, 'Hanya Owner yang dapat menggunakan perintah ini.');

  const db = await readDB();
  const logs = Array.isArray(db.sendMessageLogs) ? db.sendMessageLogs : [];

  if (logs.length === 0) {
    return bot.sendMessage(chatId, 'Belum ada riwayat pengiriman pesan anon.');
  }

  const filterUserId = match && match[1] ? match[1].trim() : null;
  const filtered = filterUserId
    ? logs.filter(l => l.fromId === filterUserId || l.fromUsername === filterUserId || l.fromUsername === `@${filterUserId}`)
    : logs;

  if (filtered.length === 0) {
    return bot.sendMessage(chatId, `Tidak ada riwayat pesan untuk user \`${filterUserId}\`.`, { parse_mode: 'Markdown' });
  }

  const recent = filtered.slice(-20).reverse();
  const lines = recent.map((l, i) => {
    const time = new Date(l.timestamp).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    const sender = l.fromUsername ? `${l.fromName} (${l.fromUsername})` : l.fromName;
    const preview = l.message.length > 60 ? l.message.slice(0, 60) + '…' : l.message;
    return `*${i + 1}.* [${time}]\n👤 *Dari:* ${sender} \`[${l.fromId}]\`\n📨 *Ke:* \`${l.targetId}\`\n💬 ${preview}`;
  });

  const header = filterUserId
    ? `📋 *Riwayat Pesan Anon — User ${filterUserId}*\n_(${filtered.length} total, menampilkan ${recent.length} terbaru)_\n\n`
    : `📋 *Riwayat Pesan Anon — Semua User*\n_(${logs.length} total, menampilkan ${recent.length} terbaru)_\n\nGunakan \`/msglogs <userId>\` untuk filter per user.\n\n`;

  const chunks = [];
  let current = header;
  for (const line of lines) {
    if ((current + '\n\n' + line).length > 3800) {
      chunks.push(current);
      current = line;
    } else {
      current += (current === header ? '' : '\n\n') + line;
    }
  }
  chunks.push(current);

  for (const chunk of chunks) {
    await bot.sendMessage(chatId, chunk, { parse_mode: 'Markdown' });
  }
});

// =========================
// FITUR CS LIVE CHAT
// =========================

// User: buka sesi CS
bot.onText(/\/cs$/i, async (msg) => {
  const chatId = String(msg.chat.id).trim();
  const fromId = String(msg.from.id).trim();

  if (fromId === String(OWNER_ID)) {
    return bot.sendMessage(chatId, 'Kamu adalah Owner. Gunakan /cslist, /reply, dan /csend untuk mengelola sesi CS.');
  }

  if (csSessionStorage.has(fromId)) {
    return bot.sendMessage(chatId,
      `*Sesi CS Sudah Aktif*\n\nKamu sudah memiliki sesi live chat yang aktif. Langsung ketik pesanmu dan CS akan membalasnya.\n\nKetik /endcs untuk mengakhiri sesi.`,
      { parse_mode: 'Markdown' }
    );
  }

  await verifyUser(chatId, msg.from.first_name, msg.from.username);
  const name = msg.from.first_name || 'Pengguna';
  const username = msg.from.username ? `@${msg.from.username}` : 'Tidak ada username';

  csSessionStorage.set(fromId, {
    startedAt: new Date().toISOString(),
    lastActivity: Date.now(),
    name,
    username,
    chatId,
    timeoutId: null
  });
  resetCsTimeout(fromId);

  await bot.sendMessage(chatId,
    `*Sesi CS Live Dimulai*\n\nHalo ${name}! Sesi live chat kamu dengan CS sudah aktif.\n\nSilakan ketik pesanmu sekarang dan CS akan segera membalas.\nKetik /endcs untuk mengakhiri sesi kapan saja.\n\n_Sesi akan otomatis ditutup jika tidak ada aktivitas selama 30 menit._`,
    { parse_mode: 'Markdown' }
  );

  try {
    const startTime = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    await bot.sendMessage(OWNER_ID,
      `🟢 *Sesi CS Baru*\n\n👤 *Nama:* ${name}\n🌐 *Username:* ${username}\n🆔 *ID:* \`${fromId}\`\n🕐 *Waktu:* ${startTime}\n\nBalas dengan:\n/reply ${fromId} <pesan>`,
      { parse_mode: 'Markdown' }
    );
  } catch {}
});

// User: akhiri sesi CS sendiri
bot.onText(/\/endcs$/i, async (msg) => {
  const chatId = String(msg.chat.id).trim();
  const fromId = String(msg.from.id).trim();

  if (!csSessionStorage.has(fromId)) {
    return bot.sendMessage(chatId, 'Kamu tidak memiliki sesi CS yang aktif saat ini.');
  }

  const session = csSessionStorage.get(fromId);
  if (session.timeoutId) clearTimeout(session.timeoutId);
  csSessionStorage.delete(fromId);

  await bot.sendMessage(chatId,
    `*Sesi CS Diakhiri*\n\nTerima kasih sudah menghubungi CS. Sesi live chat kamu telah ditutup.\n\nJika masih ada pertanyaan, ketik /cs untuk membuka sesi baru.`,
    { parse_mode: 'Markdown' }
  );

  try {
    const duration = Math.round((Date.now() - new Date(session.startedAt).getTime()) / 60000);
    await bot.sendMessage(OWNER_ID,
      `🔴 *Sesi CS Ditutup oleh User*\n\n👤 *Nama:* ${session.name}\n🆔 *ID:* \`${fromId}\`\n⏱ *Durasi:* ±${duration} menit`,
      { parse_mode: 'Markdown' }
    );
  } catch {}
});

// Owner: lihat daftar sesi CS aktif
bot.onText(/\/cslist$/i, async (msg) => {
  const chatId = String(msg.chat.id).trim();
  const fromId = String(msg.from.id).trim();

  if (fromId !== String(OWNER_ID)) return bot.sendMessage(chatId, 'Hanya Owner yang dapat menggunakan perintah ini.');

  if (csSessionStorage.size === 0) {
    return bot.sendMessage(chatId, 'Tidak ada sesi CS yang aktif saat ini.');
  }

  const lines = [];
  csSessionStorage.forEach((session, userId) => {
    const duration = Math.round((Date.now() - new Date(session.startedAt).getTime()) / 60000);
    lines.push(`👤 *${session.name}* (${session.username})\n🆔 \`${userId}\` — ⏱ ±${duration} menit\n↪ /reply ${userId} <pesan>`);
  });

  await bot.sendMessage(chatId,
    `📋 *Sesi CS Aktif (${csSessionStorage.size})*\n\n${lines.join('\n\n')}`,
    { parse_mode: 'Markdown' }
  );
});

// Owner: tutup paksa sesi CS user
bot.onText(/\/csend(?:\s+(\d+))?$/i, async (msg, match) => {
  const chatId = String(msg.chat.id).trim();
  const fromId = String(msg.from.id).trim();

  if (fromId !== String(OWNER_ID)) return bot.sendMessage(chatId, 'Hanya Owner yang dapat menggunakan perintah ini.');

  if (!match || !match[1]) {
    return bot.sendMessage(chatId, 'Usage: /csend <userId>');
  }

  const targetId = match[1].trim();

  if (!csSessionStorage.has(targetId)) {
    return bot.sendMessage(chatId, `User \`${targetId}\` tidak memiliki sesi CS aktif.`, { parse_mode: 'Markdown' });
  }

  const session = csSessionStorage.get(targetId);
  if (session.timeoutId) clearTimeout(session.timeoutId);
  csSessionStorage.delete(targetId);

  await bot.sendMessage(chatId, `Sesi CS untuk user \`${targetId}\` (${session.name}) telah ditutup.`, { parse_mode: 'Markdown' });

  try {
    await bot.sendMessage(Number(targetId),
      `*Sesi CS Diakhiri*\n\nSesi live chat kamu telah ditutup oleh CS.\n\nJika masih ada pertanyaan, ketik /cs untuk membuka sesi baru.`,
      { parse_mode: 'Markdown' }
    );
  } catch {}
});

// Owner: balas pesan user di CS
bot.onText(/\/reply(?:\s+(\d+))?(?:\s+([\s\S]+))?$/i, async (msg, match) => {
  const chatId = String(msg.chat.id).trim();
  const fromId = String(msg.from.id).trim();

  if (fromId !== String(OWNER_ID)) return bot.sendMessage(chatId, 'Hanya Owner yang dapat menggunakan perintah ini.');

  if (!match || !match[1] || !match[2]) {
    return bot.sendMessage(chatId, 'Usage: /reply <userId> <pesan>');
  }

  const targetId = match[1].trim();
  const replyText = match[2].trim();

  try {
    await bot.sendMessage(Number(targetId),
      `💬 *Pesan dari CS:*\n\n${replyText}`,
      { parse_mode: 'Markdown' }
    );
    const session = csSessionStorage.get(targetId);
    const displayName = session ? session.name : targetId;
    await bot.sendMessage(chatId, `✅ Pesan terkirim ke ${displayName} (\`${targetId}\`).`, { parse_mode: 'Markdown' });
  } catch (err) {
    await bot.sendMessage(chatId, `Gagal mengirim pesan ke user ${targetId}: ${err.message}`);
  }
});

// Relay pesan user ke Owner jika sesi CS aktif (teks & foto)
bot.on('message', async (msg) => {
  const isText = !!msg.text;
  const isPhoto = !!(msg.photo && msg.photo.length > 0);

  if (!isText && !isPhoto) return;
  if (isText && msg.text.startsWith('/')) return;

  const fromId = String(msg.from?.id).trim();
  const chatId = String(msg.chat.id).trim();

  if (!csSessionStorage.has(fromId)) return;
  if (String(chatId) === String(OWNER_ID)) return;

  const session = csSessionStorage.get(fromId);
  const name = session.name;
  const username = session.username;
  const time = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
  const header = `📨 *[CS] Pesan Masuk*\n\n👤 *${name}* (${username})\n🆔 \`${fromId}\`\n🕐 ${time}\n\n`;

  resetCsTimeout(fromId);

  try {
    if (isPhoto) {
      const fileId = msg.photo[msg.photo.length - 1].file_id;
      const caption = msg.caption ? `💬 ${msg.caption}\n\n` : '';
      if (process.env.CS_AI_ASSIST !== 'false') {
        try {
          const aiReply = await askCsAssistant(fromId, msg.caption || 'User mengirim foto tanpa caption.');
          await bot.sendMessage(chatId, `🤖 *EMA CS Assistant:*\n\n${aiReply}`, { parse_mode: 'Markdown' });
        } catch {}
      }
      await bot.sendPhoto(OWNER_ID, fileId, {
        caption: `${header}🖼 *Foto dikirim*\n${caption}↪ /reply ${fromId} <pesan>`,
        parse_mode: 'Markdown'
      });
    } else {
      if (process.env.CS_AI_ASSIST !== 'false') {
        try {
          const aiReply = await askCsAssistant(fromId, msg.text);
          await bot.sendMessage(chatId, `🤖 *EMA CS Assistant:*\n\n${aiReply}`, { parse_mode: 'Markdown' });
        } catch {}
      }
      await bot.sendMessage(OWNER_ID,
        `${header}💬 ${msg.text}\n\n↪ /reply ${fromId} <pesan>`,
        { parse_mode: 'Markdown' }
      );
    }
    await bot.sendMessage(chatId, `✅ Pesanmu sudah diteruskan ke CS. Tunggu balasan sebentar ya.`);
  } catch {
    await bot.sendMessage(chatId, 'Gagal meneruskan pesan ke CS. Silakan coba lagi.');
  }
});

// =========================
// DELETEMAIL, BROADCAST, BAN, UNBAN
// =========================

// User: hapus sesi email aktif
bot.onText(/\/deletemail$/i, async (msg) => {
  const chatId = String(msg.chat.id).trim();
  const user = await verifyUser(chatId, msg.from.first_name, msg.from.username);
  if (!user) return bot.sendMessage(chatId, 'Akun kamu telah diblokir dari menggunakan bot ini. Hubungi admin jika ada kesalahan.');

  if (!user.activeEmail) {
    return bot.sendMessage(chatId,
      `*Tidak Ada Sesi Aktif*\n\nKamu tidak memiliki sesi email yang sedang aktif saat ini.`,
      { parse_mode: 'Markdown' }
    );
  }

  const deletedEmail = user.activeEmail;
  const db = await readDB();
  db.users[chatId].activeEmail = null;
  db.users[chatId].activeEmailToken = null;
  db.users[chatId].emailExpiry = null;
  await writeDB(db);

  await bot.sendMessage(chatId,
    `*Sesi Email Dihapus*\n\nAlamat email \`${deletedEmail}\` telah berhasil dihapus dari akunmu.\n\nGunakan /createmailr atau /createmailc untuk membuat sesi baru kapan saja.`,
    { parse_mode: 'Markdown' }
  );
});

// Owner: broadcast pesan ke semua user
bot.onText(/\/broadcast(?:\s+([\s\S]+))?$/i, async (msg, match) => {
  const chatId = String(msg.chat.id).trim();
  const fromId = String(msg.from?.id).trim();
  if (fromId !== String(OWNER_ID)) return bot.sendMessage(chatId, 'Hanya Owner yang dapat menggunakan perintah ini.');

  if (!match || !match[1] || !match[1].trim()) {
    return bot.sendMessage(chatId, 'Usage: /broadcast <pesan>');
  }

  const broadcastText = match[1].trim();
  const db = await readDB();
  const userIds = Object.keys(db.users);

  await bot.sendMessage(chatId, `📢 Mengirim broadcast ke ${userIds.length} user...`);

  let success = 0;
  let failed = 0;

  for (const uid of userIds) {
    try {
      await bot.sendMessage(Number(uid),
        `📢 *Pengumuman dari Admin*\n\n${broadcastText}`,
        { parse_mode: 'Markdown' }
      );
      success++;
    } catch {
      failed++;
    }
    await new Promise(r => setTimeout(r, 50));
  }

  await bot.sendMessage(chatId,
    `✅ *Broadcast Selesai*\n\n• Berhasil: ${success} user\n• Gagal: ${failed} user\n• Total: ${userIds.length} user`,
    { parse_mode: 'Markdown' }
  );
});

// Owner: ban user
bot.onText(/\/ban(?:\s+(\d+))?$/i, async (msg, match) => {
  const chatId = String(msg.chat.id).trim();
  const fromId = String(msg.from?.id).trim();
  if (fromId !== String(OWNER_ID)) return bot.sendMessage(chatId, 'Hanya Owner yang dapat menggunakan perintah ini.');

  if (!match || !match[1]) {
    return bot.sendMessage(chatId, 'Usage: /ban <userId>');
  }

  const targetId = match[1].trim();
  if (targetId === String(OWNER_ID)) {
    return bot.sendMessage(chatId, 'Tidak dapat memban Owner.');
  }

  const db = await readDB();
  if (!db.users[targetId]) {
    db.users[targetId] = { name: 'Unknown', points: 0, banned: false };
  }

  if (db.users[targetId].banned) {
    return bot.sendMessage(chatId, `User \`${targetId}\` sudah dalam status banned.`, { parse_mode: 'Markdown' });
  }

  db.users[targetId].banned = true;
  banStorage.add(targetId);
  await writeDB(db);
  await appendAuditLog(fromId, 'ban', targetId, { banned: false }, { banned: true });

  await bot.sendMessage(chatId, `🚫 User \`${targetId}\` berhasil dibanned dari bot.`, { parse_mode: 'Markdown' });
  try {
    await bot.sendMessage(Number(targetId), `Akun kamu telah diblokir dari menggunakan bot ini. Hubungi admin jika ada kesalahan.`);
  } catch {}
});

// Owner: unban user
bot.onText(/\/unban(?:\s+(\d+))?$/i, async (msg, match) => {
  const chatId = String(msg.chat.id).trim();
  const fromId = String(msg.from?.id).trim();
  if (fromId !== String(OWNER_ID)) return bot.sendMessage(chatId, 'Hanya Owner yang dapat menggunakan perintah ini.');

  if (!match || !match[1]) {
    return bot.sendMessage(chatId, 'Usage: /unban <userId>');
  }

  const targetId = match[1].trim();
  const db = await readDB();

  if (!db.users[targetId] || !db.users[targetId].banned) {
    return bot.sendMessage(chatId, `User \`${targetId}\` tidak dalam status banned.`, { parse_mode: 'Markdown' });
  }

  db.users[targetId].banned = false;
  banStorage.delete(targetId);
  await writeDB(db);
  await appendAuditLog(fromId, 'unban', targetId, { banned: true }, { banned: false });

  await bot.sendMessage(chatId, `✅ User \`${targetId}\` berhasil di-unban dari bot.`, { parse_mode: 'Markdown' });
  try {
    await bot.sendMessage(Number(targetId), `Akun kamu telah dibuka blokirnya. Kamu bisa menggunakan bot kembali.`);
  } catch {}
});

// =============================================================
// TICTACTOE GAME ENGINE
// =============================================================

function checkTTTWinner(board) {
  const lines = [
    [0, 1, 2], [3, 4, 5], [6, 7, 8],
    [0, 3, 6], [1, 4, 7], [2, 5, 8],
    [0, 4, 8], [2, 4, 6]
  ];
  for (const [a, b, c] of lines) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return board[a];
    }
  }
  return null;
}

function minimaxTTT(board, isMaximizing) {
  const winner = checkTTTWinner(board);
  if (winner === 'O') return 10;
  if (winner === 'X') return -10;
  if (board.every(c => c !== '')) return 0;

  if (isMaximizing) {
    let best = -Infinity;
    for (let i = 0; i < 9; i++) {
      if (board[i] === '') {
        board[i] = 'O';
        best = Math.max(best, minimaxTTT(board, false));
        board[i] = '';
      }
    }
    return best;
  } else {
    let best = Infinity;
    for (let i = 0; i < 9; i++) {
      if (board[i] === '') {
        board[i] = 'X';
        best = Math.min(best, minimaxTTT(board, true));
        board[i] = '';
      }
    }
    return best;
  }
}

function getTTTBotMove(board) {
  const empty = board.reduce((acc, c, i) => c === '' ? [...acc, i] : acc, []);
  if (empty.length === 0) return -1;

  // Prioritas 1: Ambil kemenangan langsung jika tersedia (selalu)
  for (const i of empty) {
    board[i] = 'O';
    if (checkTTTWinner(board)) { board[i] = ''; return i; }
    board[i] = '';
  }

  // 10% chance: gerakan acak — bisa lewatkan blokir (beri peluang user menang)
  if (Math.random() < 0.10) {
    return empty[Math.floor(Math.random() * empty.length)];
  }

  // Prioritas 2: Blokir langkah menang user
  for (const i of empty) {
    board[i] = 'X';
    if (checkTTTWinner(board)) { board[i] = ''; return i; }
    board[i] = '';
  }

  // Prioritas 3: Minimax untuk gerakan strategis terbaik
  let bestScore = -Infinity;
  let bestMove = empty[0];
  for (const i of empty) {
    board[i] = 'O';
    const score = minimaxTTT(board, false);
    board[i] = '';
    if (score > bestScore) {
      bestScore = score;
      bestMove = i;
    }
  }
  return bestMove;
}

function renderTTTKeyboard(board, disabled) {
  const rows = [];
  for (let r = 0; r < 3; r++) {
    const row = [];
    for (let c = 0; c < 3; c++) {
      const i = r * 3 + c;
      const cell = board[i];
      const label = cell === 'X' ? '❌' : cell === 'O' ? '⭕' : String(i + 1);
      const cbData = (disabled || cell !== '') ? 'ttt_noop' : `ttt_${i}`;
      row.push({ text: label, callback_data: cbData });
    }
    rows.push(row);
  }
  return { inline_keyboard: rows };
}

function renderTTTText(status, note) {
  if (status === 'playing') {
    const whoFirst = note === 'bot_first'
      ? `🎲 *Undian: Bot jalan duluan!*\n\n`
      : `🎲 *Undian: Kamu jalan duluan!*\n\n`;
    return (
      `🎮 *TIC-TAC-TOE*\n\n` +
      whoFirst +
      `❌ = Kamu  |  ⭕ = Bot\n\n` +
      `Giliran kamu! Ketuk kotak kosong untuk bergerak.\n\n` +
      `🏆 Menang = *+${TTT_WIN_REWARD} Poin* gratis!`
    );
  }
  if (status === 'user_win') {
    const winsLeft = typeof note === 'number' ? note : 0;
    const limitNote = winsLeft > 0
      ? `Sisa kemenangan berbayar hari ini: *${winsLeft}x* lagi.\nKetik /tictac untuk main lagi.`
      : `Batas kemenangan harian (3x) telah tercapai. Kembali lagi besok!`;
    return (
      `🎮 *TIC-TAC-TOE*\n\n` +
      `🎉 *Selamat! Kamu Menang!*\n\n` +
      `*+${TTT_WIN_REWARD} Poin* telah ditambahkan ke akun kamu.\n\n` +
      limitNote
    );
  }
  if (status === 'bot_win') {
    return (
      `🎮 *TIC-TAC-TOE*\n\n` +
      `😔 *Bot Menang!*\n\n` +
      `Nasib baik lain kali... Ketik /tictac untuk main lagi.`
    );
  }
  if (status === 'draw') {
    return (
      `🎮 *TIC-TAC-TOE*\n\n` +
      `🤝 *Seri!*\n\n` +
      `Tidak ada yang menang kali ini. Ketik /tictac untuk main lagi.`
    );
  }
  return '🎮 TIC-TAC-TOE';
}

// /tictac — mulai game baru
bot.onText(/\/tictac$/i, async (msg) => {
  const chatId = String(msg.chat.id).trim();
  const user = await verifyUser(chatId, msg.from?.first_name, msg.from?.username);
  if (!user) return bot.sendMessage(chatId, 'Akun kamu telah diblokir dari menggunakan bot ini. Hubungi admin jika ada kesalahan.');

  // Cek limit kemenangan harian (maks 3x menang per hari)
  if ((user.dailyTTTWins || 0) >= 3) {
    return bot.sendMessage(chatId,
      `🎮 *TIC-TAC-TOE — Limit Harian Tercapai*\n\nKamu sudah menang *3x* hari ini dan tidak bisa mendapatkan poin lagi.\n\nKembali lagi besok untuk bermain!`,
      { parse_mode: 'Markdown' }
    );
  }

  // Reset game lama jika ada
  if (tictacStorage.has(chatId)) {
    const oldGame = tictacStorage.get(chatId);
    await bot.editMessageReplyMarkup(
      { inline_keyboard: [] },
      { chat_id: chatId, message_id: oldGame.messageId }
    ).catch(() => {});
    tictacStorage.delete(chatId);
  }

  const board = Array(9).fill('');

  // Tentukan siapa yang jalan duluan secara acak (50/50)
  const botGoesFirst = Math.random() < 0.5;
  let firstTurnNote = '';

  if (botGoesFirst) {
    const firstMove = getTTTBotMove([...board]);
    if (firstMove !== -1) {
      board[firstMove] = 'O';
      firstTurnNote = 'bot_first';
    }
  }

  const sent = await bot.sendMessage(
    chatId,
    renderTTTText('playing', firstTurnNote),
    {
      parse_mode: 'Markdown',
      reply_markup: renderTTTKeyboard(board, false)
    }
  );

  tictacStorage.set(chatId, { board, messageId: sent.message_id });
});

// =============================================================
// AI CHAT — EMA (Electronic Mail Assistant) powered by Groq
// =============================================================

async function askEMA(chatId, userMessage) {
  let history = aiChatHistory.get(chatId) || [];

  history.push({ role: 'user', content: userMessage });

  // Batasi history agar tidak terlalu panjang
  if (history.length > AI_MAX_HISTORY) {
    history = history.slice(history.length - AI_MAX_HISTORY);
  }

  const completion = await groq.chat.completions.create({
    model: 'llama-3.3-70b-versatile',
    messages: [
      { role: 'system', content: AI_SYSTEM_PROMPT },
      ...history
    ],
    max_tokens: 1024,
    temperature: 0.8
  });

  const reply = completion.choices[0]?.message?.content || 'Maaf, saya tidak bisa memproses permintaan itu sekarang.';

  history.push({ role: 'assistant', content: reply });
  aiChatHistory.set(chatId, history);

  return reply;
}

async function askSiputzxAI(userMessage) {
  const res = await axios.get('https://api.siputzx.my.id/api/ai/glm47flash', {
    params: { query: userMessage },
    timeout: 20000
  });
  return res.data?.data || res.data?.result || res.data?.message || res.data?.response || null;
}

// /ai <pesan> — chat dengan EMA
bot.onText(/\/ai(?:\s+([\s\S]+))?$/i, async (msg, match) => {
  const chatId = String(msg.chat.id).trim();
  const user = await verifyUser(chatId, msg.from?.first_name, msg.from?.username);
  if (!user) return;

  const message = match && match[1] ? match[1].trim() : null;

  if (!message) {
    return bot.sendMessage(chatId,
      `🤖 *EMA — Asisten AI Bot Ini*\n\nHai! Aku EMA, asisten pintar yang siap membantumu.\n\nCara pakai:\n\`/ai <pertanyaan kamu>\`\n\nContoh:\n\`/ai cara dapet poin gratis gimana?\`\n\`/ai bedanya A-Tier sama S-Tier apa?\`\n\`/ai aku lagi bingung nih bantu dong\`\n\nKetik /clearai untuk hapus riwayat percakapan kita.`,
      { parse_mode: 'Markdown' }
    );
  }

  await bot.sendChatAction(chatId, 'typing').catch(() => {});

  try {
    let reply;
    try {
      reply = await askEMA(chatId, message);
    } catch {
      reply = await askSiputzxAI(message);
    }
    if (!reply) reply = 'Maaf, EMA lagi gangguan nih. Coba lagi sebentar ya!';
    await bot.sendMessage(chatId, reply, { parse_mode: 'Markdown' }).catch(async () => {
      // Fallback tanpa markdown jika parsing gagal
      await bot.sendMessage(chatId, reply);
    });
  } catch (err) {
    console.error('AI Error:', err.message);
    await bot.sendMessage(chatId,
      `Maaf, EMA lagi gangguan nih. Coba lagi sebentar ya! 😅\n\n_Error: ${err.message}_`,
      { parse_mode: 'Markdown' }
    );
  }
});

// /clearai — reset riwayat percakapan AI
bot.onText(/\/clearai$/i, async (msg) => {
  const chatId = String(msg.chat.id).trim();
  const user = await verifyUser(chatId, msg.from?.first_name, msg.from?.username);
  if (!user) return;

  aiChatHistory.delete(chatId);
  await bot.sendMessage(chatId,
    `🧹 *Riwayat percakapan dihapus!*\n\nEMA sudah lupa semua obrolan kita sebelumnya. Mulai percakapan baru dengan /ai ya!`,
    { parse_mode: 'Markdown' }
  );
});
