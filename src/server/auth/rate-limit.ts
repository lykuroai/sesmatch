// 試行回数の制限（2026-12-27 郭指示。総当たり・大量試行の抑止）。
// 一定時間内の回数をメモリ上で数える（アプリは1プロセス運用。再起動で数え直しになる）。
// 対象: ログイン失敗（接続元 IP 単位・メールアドレス単位）、運営トークンの不一致（IP 単位）、登録用URLの送信依頼（IP 単位）

export type RateLimitRule = { limit: number; windowMs: number };

const MINUTE = 60_000;
const MAX_KEYS = 20_000; // これを超えたら期限切れのキーを掃除する（メモリの上限）

export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(readonly rule: RateLimitRule) {}

  private recent(key: string, now: number): number[] {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.rule.windowMs);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }

  // 制限中なら解除までのミリ秒、制限していなければ 0
  blockedFor(key: string, now = Date.now()): number {
    const list = this.recent(key, now);
    if (list.length < this.rule.limit) return 0;
    // 窓内の古い方から数えて「上限に達した回」が窓を出るまで
    return list[list.length - this.rule.limit] + this.rule.windowMs - now;
  }

  // 1回分を記録する。この記録で上限に達した（制限が始まった）ときだけ true
  hit(key: string, now = Date.now()): boolean {
    const list = this.recent(key, now);
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > MAX_KEYS) for (const k of [...this.hits.keys()]) this.recent(k, now);
    return list.length === this.rule.limit;
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  clear(): void {
    this.hits.clear();
  }
}

// ログイン失敗: 同じ接続元から15分に20回、同じメールアドレス宛に15分に10回まで
export const loginFailByIp = new RateLimiter({ limit: 20, windowMs: 15 * MINUTE });
export const loginFailByEmail = new RateLimiter({ limit: 10, windowMs: 15 * MINUTE });
// 運営トークンの不一致: 同じ接続元から15分に60回まで（運営コンソールは1回の入力で6本の API を同時に呼ぶため＝入力10回分）
export const adminFailByIp = new RateLimiter({ limit: 60, windowMs: 15 * MINUTE });
// 登録用URLの送信依頼: 同じ接続元から1時間に10回まで（成否を問わず数える）
export const emailVerificationByIp = new RateLimiter({ limit: 10, windowMs: 60 * MINUTE });

// 利用者向けの待ち時間表記（分単位に切り上げ）
export function waitMinutes(ms: number): number {
  return Math.max(1, Math.ceil(ms / MINUTE));
}

// テスト用: すべての回数を消す
export function resetRateLimits(): void {
  for (const l of [loginFailByIp, loginFailByEmail, adminFailByIp, emailVerificationByIp]) l.clear();
}
