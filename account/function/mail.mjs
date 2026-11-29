const copy = {
  ru: { subject: 'Вход в кабинет на zavarov.com', action: 'Войти в кабинет', note: 'Ссылка действует 15 минут. Если вы ее не запрашивали, просто пропустите это письмо.' },
  en: { subject: 'Sign in to your account on zavarov.com', action: 'Sign in to your account', note: 'This link expires in 15 minutes. If you did not request it, you can ignore this email.' },
};

export async function sendLoginLink({ iamToken, recipient, loginURL, language }) {
  const { subject, action, note } = copy[language] ?? copy.ru;
  const href = loginURL.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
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
          Text: field(`${action}: ${loginURL.href}\n\n${note}`),
          Html: field(`<p><a href="${href}">${action}</a></p><p>${note}</p>`),
        },
      } },
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('Postbox returned HTTP ' + response.status);
}
