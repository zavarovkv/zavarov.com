const copy = {
  ru: {
    subject: 'Вход в кабинет на zavarov.com',
    action: 'Войти в кабинет',
    expiry: 'Ссылка действует 15 минут.',
    notice: 'Если вы ее не запрашивали, пропустите это письмо.',
  },
  en: {
    subject: 'Sign in to your account on zavarov.com',
    action: 'Sign in to your account',
    expiry: 'This link expires in 15 minutes.',
    notice: 'If you didn’t request it, you can ignore this email.',
  },
};

export class PostboxRejection extends Error {}

export async function sendLoginLink({ iamToken, recipient, loginURL, language }) {
  const { subject, action, expiry, notice } = copy[language] ?? copy.ru;
  const href = loginURL.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  const html = `<div style="font-family:Arial,Helvetica,sans-serif">
<p style="margin:0 0 12px"><a href="${href}" style="color:#005ea3;font-size:18px;line-height:24px;font-weight:700;text-decoration:underline">${action}</a></p>
<p style="margin:0;color:#727272;font-size:13px;line-height:17px">${expiry}<br>${notice}</p>
</div>`;
  return sendMessage(iamToken, recipient, subject, `${action}: ${loginURL.href}\n\n${expiry}\n${notice}`, html);
}

export async function sendEventNotice({ iamToken, recipient, item, language }) {
  const en = language === 'en';
  const name = en && item.titleEn || item.title;
  const subject = en ? `Materials are available for ${name}` : `Открыты материалы события «${name}»`;
  const message = en ? `You now have access to the materials for “${name}”.` : `Вам открыты материалы события «${name}».`;
  const action = en ? 'Open your account' : 'Открыть кабинет';
  const href = 'https://zavarov.com/profile/open?lang=' + (en ? 'en' : 'ru') + '&event=' + item.id;
  const escaped = message.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return sendMessage(iamToken, recipient, subject, message + '\n\n' + action + ': ' + href,
    `<div style="font:16px/1.5 Arial,sans-serif"><p>${escaped}</p><a style="color:#005ea3;font-weight:bold" href="${href.replace('&','&amp;')}">${action}</a></div>`);
}

async function sendMessage(iamToken, recipient, subject, text, html) {
  const field = Data => ({ Data, Charset: 'UTF-8' });
  const response = await fetch('https://postbox.cloud.yandex.net/v2/email/outbound-emails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-YaCloud-SubjectToken': iamToken },
    body: JSON.stringify({
      FromEmailAddress: 'info@zavarov.com',
      Destination: { ToAddresses: [recipient] },
      Content: { Simple: {
        Subject: field(subject),
        Body: {
          Text: field(text),
          Html: field(html),
        },
      } },
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const message = 'Postbox returned HTTP ' + response.status;
    if (response.status >= 400 && response.status < 500 && response.status !== 408) throw new PostboxRejection(message);
    throw new Error(message);
  }
}
