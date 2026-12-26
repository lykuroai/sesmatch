"use client";

// URL 等の表示＋コピー（クリップボードが使えない環境では選択してコピーしてもらう）
import { useState } from "react";

export function CopyText({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* 非対応環境では手動コピー */
    }
  }
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-2">
      <code className="break-all rounded bg-white px-2 py-1 text-xs text-slate-800">{text}</code>
      <button type="button" onClick={copy} className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50">
        {copied ? "コピーしました" : "コピー"}
      </button>
    </span>
  );
}
