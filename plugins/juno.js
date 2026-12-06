
'use strict';

const crypto = require('crypto');

const API_BASE = 'https://api.mail.tm';
const sessions = new Map();

async function reqJson(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      ...(options.headers || {})
    }
  });

  const text = await res.text();
  let data = null;

  try {
    data = text ? JSON.parse(text) : null;
  } catch (_) {
    data = { raw: text };
  }

  if (!res.ok) {
    throw new Error(
      data?.message ||
      data?.['hydra:description'] ||
      `HTTP ${res.status}`
    );
  }

  return data;
}

async function createTempMail() {
  const domainsData = await reqJson(`${API_BASE}/domains`);

  const members = Array.isArray(domainsData)
    ? domainsData
    : (domainsData['hydra:member'] || []);

  const domainObj =
    members.find(d => d.isActive !== false && d.domain) ||
    members[0];

  if (!domainObj?.domain) {
    throw new Error('No active mail domain available');
  }

  const rand = crypto.randomBytes(5).toString('hex');
  const address = `juno${rand}@${domainObj.domain}`;
  const password = crypto.randomBytes(10).toString('hex');

  await reqJson(`${API_BASE}/accounts`, {
    method: 'POST',
    body: JSON.stringify({ address, password })
  });

  const tokenData = await reqJson(`${API_BASE}/token`, {
    method: 'POST',
    body: JSON.stringify({ address, password })
  });

  return {
    address,
    password,
    token: tokenData.token,
    id: tokenData.id
  };
}

async function fetchMessages(token) {
  const data = await reqJson(`${API_BASE}/messages`, {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  return Array.isArray(data)
    ? data
    : (data['hydra:member'] || []);
}

async function fetchMessageDetail(token, msgId) {
  return await reqJson(
    `${API_BASE}/messages/${msgId}`,
    {
      headers: {
        Authorization: `Bearer ${token}`
      }
    }
  );
}

async function sendText(message, text) {
  if (typeof message.reply === 'function') {
    return await message.reply(text);
  }

  const jid =
    message.jid ||
    message.chat ||
    message.key?.remoteJid;

  if (
    message.sock &&
    typeof message.sock.sendMessage === 'function' &&
    jid
  ) {
    return await message.sock.sendMessage(
      jid,
      { text },
      { quoted: message.msg || message }
    );
  }
}

function getChatSession(chatId) {
  for (const [, val] of sessions.entries()) {
    if (val.chatId === chatId) {
      return val;
    }
  }
  return null;
}

async function getLatestMail(session) {
  const msgs = await fetchMessages(session.token);

  if (!msgs.length) {
    return null;
  }

  const latest = msgs[0];
  let detail = latest;

  try {
    detail = await fetchMessageDetail(
      session.token,
      latest.id
    );
  } catch (_) {}

  return {
    latest,
    detail,
    messages: msgs
  };
}

// CREATE TEMP MAIL
Cosmo(
  {
    pattern: 'Juno',
    fromMe: false,
    desc: 'Generate temporary email address',
    type: 'tools'
  },
  async (message) => {
    const chatId =
      message.jid ||
      message.chat ||
      message.key?.remoteJid;

    try {
      await sendText(
        message,
        '⏳ Creating Your Temporary Email....'
      );

      const created = await createTempMail();

      sessions.set(
        created.address.toLowerCase(),
        { ...created, chatId }
      );

      await sendText(
        message,
        `🖐🏻 JUNO TEMP MAIL CREATED!!\n\n` +
        `✉️ Email: ${created.address}\n` +
        `🔐 Password: ${created.password}\n\n` +
        `INBOX            Junoinbox\n` +
        `OTP               Junootp\n` +
        `PASSWORD    Junopass`
      );

    } catch (err) {
      await sendText(
        message,
        `❌ Temp Mail Error: ${err.message || err}`
      );
    }
  }
);

// CHECK INBOX
Cosmo(
  {
    pattern: 'junoinbox',
    fromMe: false,
    desc: 'Check latest temporary email messages',
    type: 'tools'
  },
  async (message) => {
    const chatId =
      message.jid ||
      message.chat ||
      message.key?.remoteJid;

    const rawBody = String(
      message.body || message.text || ''
    ).trim();

    const arg1 = rawBody.split(/\s+/)[1]?.trim();

    try {
      const targetEmail =
        arg1 && arg1.includes('@')
          ? arg1.toLowerCase()
          : null;

      let session = null;

      if (targetEmail && sessions.has(targetEmail)) {
        session = sessions.get(targetEmail);
      } else {
        session = getChatSession(chatId);
      }

      if (!session?.token) {
        await sendText(
          message,
          '❌ No active Temp Mail found.\n' +
          'Send .juno to create a new email.'
        );
        return;
      }

      const result = await getLatestMail(session);

      if (!result) {
        await sendText(
          message,
          `📥 JUNO TEMP MAIL INBOX\n\n` +
          `Email: ${session.address}\n\n` +
          `No new emails have arrived yet.`
        );
        return;
      }

      const { latest, detail, messages } = result;

      const fromAddr =
        detail.from?.address ||
        latest.from?.address ||
        'Unknown';

      const subject =
        detail.subject ||
        latest.subject ||
        '(No Subject)';

      const bodyPreview = (
        detail.text ||
        detail.intro ||
        latest.intro ||
        ''
      ).trim().slice(0, 800) || '(Empty)';

      await sendText(
        message,
        `📥 JUNO TEMP MAIL INBOX\n\n` +
        `📧 Email: ${session.address}\n` +
        `📨 From: ${fromAddr}\n` +
        `📌 Subject: ${subject}\n` +
        `📊 Total Messages: ${messages.length}\n\n` +
        `${bodyPreview}`
      );

    } catch (err) {
      await sendText(
        message,
        `❌ Check Mail Error: ${err.message || err}`
      );
    }
  }
);

// GET OTP
Cosmo(
  {
    pattern: 'junootp',
    fromMe: false,
    desc: 'Get OTP from latest email',
    type: 'tools'
  },
  async (message) => {
    const chatId =
      message.jid ||
      message.chat ||
      message.key?.remoteJid;

    try {
      const session = getChatSession(chatId);

      if (!session?.token) {
        await sendText(
          message,
          '❌ No active Temp Mail found.\nSend .juno first.'
        );
        return;
      }

      const result = await getLatestMail(session);

      if (!result) {
        await sendText(
          message,
          '📭 No emails received yet.'
        );
        return;
      }

      const { latest, detail } = result;

      const mailText = [
        detail.subject,
        detail.text,
        detail.intro,
        latest.subject,
        latest.intro
      ].filter(Boolean).join('\n');

      const otpMatches = [
        ...mailText.matchAll(
          /(?:otp|verification|verify|code|passcode)[^\d]{0,30}(\d{4,8})/gi
        )
      ];

      let otp = otpMatches.length
        ? otpMatches[otpMatches.length - 1][1]
        : null;

      if (!otp) {
        const fallback = mailText.match(/\b\d{4,8}\b/);
        otp = fallback ? fallback[0] : null;
      }

      if (!otp) {
        await sendText(
          message,
          '❌ OTP not found in the latest email.\n' +
          'Use .junoinbox to view the email.'
        );
        return;
      }

      await sendText(
        message,
        `🔐 JUNO OTP FOUND\n\n` +
        `📧 Email: ${session.address}\n` +
        `🔢 OTP: ${otp}`
      );

    } catch (err) {
      await sendText(
        message,
        `❌ OTP Error: ${err.message || err}`
      );
    }
  }
);

// GET TEMP MAIL PASSWORD
Cosmo(
  {
    pattern: 'junopass',
    fromMe: false,
    desc: 'Get temporary email password',
    type: 'tools'
  },
  async (message) => {
    const chatId =
      message.jid ||
      message.chat ||
      message.key?.remoteJid;

    try {
      const session = getChatSession(chatId);

      if (!session?.password) {
        await sendText(
          message,
          '❌ No active Temp Mail found.\nSend .juno first.'
        );
        return;
      }

      await sendText(
        message,
        `🔑 JUNO TEMP MAIL PASSWORD\n\n` +
        `📧 Email: ${session.address}\n` +
        `🔐 Password: ${session.password}`
      );

    } catch (err) {
      await sendText(
        message,
        `❌ Password Error: ${err.message || err}`
      );
    }
  }
);
