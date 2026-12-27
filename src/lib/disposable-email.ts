// 使い捨てメールアドレス（誰でも受信箱を読める・短時間で消える捨てアドレスのサービス）の判定。
// 企業登録の申込では受け付けない（2026-12-27 郭指示。12-25 の不正な大量登録が mailnesia.com を使っていたため）。
// 純粋関数。一覧は代表的なサービスのみ（網羅ではない。見つけたら追記する）

const DISPOSABLE_DOMAINS = new Set([
  "mailnesia.com",
  "mailinator.com",
  "mailinator.net",
  "guerrillamail.com",
  "guerrillamail.net",
  "guerrillamail.org",
  "guerrillamail.biz",
  "guerrillamail.de",
  "guerrillamailblock.com",
  "sharklasers.com",
  "grr.la",
  "pokemail.net",
  "spam4.me",
  "10minutemail.com",
  "10minutemail.net",
  "10minutemail.org",
  "10minemail.com",
  "20minutemail.com",
  "temp-mail.org",
  "temp-mail.io",
  "tempmail.com",
  "tempmail.net",
  "tempmail.dev",
  "tempmail.plus",
  "tempmailo.com",
  "tempail.com",
  "tempr.email",
  "tmpmail.org",
  "tmpmail.net",
  "tmail.ws",
  "mytemp.email",
  "minutemail.com",
  "yopmail.com",
  "yopmail.net",
  "yopmail.fr",
  "trashmail.com",
  "trashmail.net",
  "trashmail.de",
  "trash-mail.com",
  "throwawaymail.com",
  "getnada.com",
  "nada.email",
  "maildrop.cc",
  "dispostable.com",
  "mohmal.com",
  "fakeinbox.com",
  "fakemail.net",
  "mailcatch.com",
  "mintemail.com",
  "discard.email",
  "discardmail.com",
  "emailondeck.com",
  "moakt.com",
  "1secmail.com",
  "1secmail.org",
  "1secmail.net",
  "burnermail.io",
  "spamgourmet.com",
  "inboxkitten.com",
  "harakirimail.com",
  "mailsac.com",
  "mail.tm",
  "mail.gw",
  "mailpoof.com",
  "emailfake.com",
  "generator.email",
  "luxusmail.org",
  "dropmail.me",
  "anonbox.net",
  "byom.de",
  "spambox.us",
  "jetable.org",
  "meltmail.com",
  "mailnull.com",
  "incognitomail.org",
  "tempinbox.com",
  "temporary-mail.net",
  "sute.jp",
  "svk.jp",
  "moimoi.re",
  "eay.jp",
  "via.tokyo.jp",
  "instaddr.ch",
]);

// メールアドレスのドメイン（またはその親ドメイン）が使い捨てサービスなら true。大文字・全角の違いは無視する
export function isDisposableEmail(email: string): boolean {
  const at = email.lastIndexOf("@");
  if (at < 0) return false;
  const labels = email
    .slice(at + 1)
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/\.$/, "")
    .split(".");
  // sub.mailnesia.com のようなサブドメインも対象にする
  for (let i = 0; i < labels.length - 1; i++) if (DISPOSABLE_DOMAINS.has(labels.slice(i).join("."))) return true;
  return false;
}
