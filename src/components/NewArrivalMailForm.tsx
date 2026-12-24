"use client";

// 新着メールの受信設定（会社マイページ「新着メール」。基本版にも提供、2026-12-24 郭指示）。
// 既定は ON・条件なし（すべての新着）。条件項目は検索画面と同じ
import { useState } from "react";
import { REMOTE_LEVEL_LABELS } from "@/lib/constants";

type Criteria = {
  q?: string;
  skills?: string[];
  rateMin?: number | null;
  rateMax?: number | null;
  remote?: string;
  location?: string;
  start?: string;
};
export type NewArrivalMailInitial = {
  enabled: boolean;
  projectEnabled: boolean;
  engineerEnabled: boolean;
  projectCriteria: Criteria;
  engineerCriteria: Criteria;
};

type FormCriteria = { q: string; skills: string; rateMin: string; rateMax: string; remote: string; location: string; start: string };
const toForm = (c: Criteria): FormCriteria => ({
  q: c.q ?? "",
  skills: (c.skills ?? []).join(", "),
  rateMin: c.rateMin != null ? String(c.rateMin) : "",
  rateMax: c.rateMax != null ? String(c.rateMax) : "",
  remote: c.remote ?? "all",
  location: c.location ?? "all",
  start: c.start ?? "all",
});
const toCriteria = (f: FormCriteria): Criteria => ({
  q: f.q.trim() || undefined,
  skills: f.skills.split(/[,、\n]/).map((s) => s.trim()).filter(Boolean).slice(0, 20),
  rateMin: f.rateMin ? parseInt(f.rateMin) : null,
  rateMax: f.rateMax ? parseInt(f.rateMax) : null,
  remote: f.remote,
  location: f.location,
  start: f.start,
});

const START_OPTIONS: [string, string][] = [
  ["1", "1か月以内"],
  ["3", "3か月以内"],
  ["6", "6か月以内"],
];
const input = "rounded border border-stone-300 px-2 py-1.5 text-sm";
const label = "mb-1 block text-xs font-bold text-stone-600";

function CriteriaFields({
  value,
  onChange,
  locations,
  labels,
  disabled,
}: {
  value: FormCriteria;
  onChange: (v: FormCriteria) => void;
  locations: string[];
  labels: { skills: string; remote: string; location: string; start: string };
  disabled: boolean;
}) {
  const set = (k: keyof FormCriteria, v: string) => onChange({ ...value, [k]: v });
  const locs = value.location !== "all" && !locations.includes(value.location) ? [value.location, ...locations] : locations;
  return (
    <fieldset disabled={disabled} className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 disabled:opacity-50">
      <div className="sm:col-span-2">
        <label className={label}>{labels.skills}（複数はカンマ区切り。すべて含むものを配信）</label>
        <input className={`${input} w-full`} value={value.skills} onChange={(e) => set("skills", e.target.value)} placeholder="例: Java, Spring Boot" />
      </div>
      <div className="sm:col-span-2">
        <label className={label}>キーワード</label>
        <input className={`${input} w-full`} value={value.q} onChange={(e) => set("q", e.target.value)} maxLength={200} placeholder="例: 金融" />
      </div>
      <div>
        <label className={label}>単価（万円）</label>
        <span className="flex items-center gap-2">
          <input type="number" min={0} max={1000} className={`${input} w-20`} value={value.rateMin} onChange={(e) => set("rateMin", e.target.value)} />
          <span className="text-xs text-stone-500">〜</span>
          <input type="number" min={0} max={1000} className={`${input} w-20`} value={value.rateMax} onChange={(e) => set("rateMax", e.target.value)} />
        </span>
      </div>
      <div>
        <label className={label}>{labels.remote}</label>
        <select className={`${input} w-full`} value={value.remote} onChange={(e) => set("remote", e.target.value)}>
          <option value="all">すべて</option>
          {Object.entries(REMOTE_LEVEL_LABELS).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
      </div>
      <div>
        <label className={label}>{labels.location}</label>
        <select className={`${input} w-full`} value={value.location} onChange={(e) => set("location", e.target.value)}>
          <option value="all">すべて</option>
          {locs.map((l) => (
            <option key={l} value={l}>{l}</option>
          ))}
        </select>
      </div>
      <div>
        <label className={label}>{labels.start}</label>
        <select className={`${input} w-full`} value={value.start} onChange={(e) => set("start", e.target.value)}>
          <option value="all">すべて</option>
          {START_OPTIONS.map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
      </div>
    </fieldset>
  );
}

export function NewArrivalMailForm({
  initial,
  projectLocations,
  engineerLocations,
}: {
  initial: NewArrivalMailInitial;
  projectLocations: string[];
  engineerLocations: string[];
}) {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [projectEnabled, setProjectEnabled] = useState(initial.projectEnabled);
  const [engineerEnabled, setEngineerEnabled] = useState(initial.engineerEnabled);
  const [project, setProject] = useState(toForm(initial.projectCriteria));
  const [engineer, setEngineer] = useState(toForm(initial.engineerCriteria));
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setInfo(null);
    setError(null);
    try {
      const res = await fetch("/api/v1/company/new-arrival-mail", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          projectEnabled,
          engineerEnabled,
          projectCriteria: toCriteria(project),
          engineerCriteria: toCriteria(engineer),
        }),
      });
      if (res.ok) setInfo(enabled ? "保存しました。次の配信日から反映されます。" : "保存しました。新着メールは配信されません。");
      else setError(((await res.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message ?? "保存に失敗しました");
    } catch {
      setError("保存に失敗しました");
    } finally {
      setBusy(false);
    }
  }

  const card = "rounded-xl border border-stone-200 bg-white p-5 shadow-sm";
  return (
    <div className="space-y-4">
      <section className={card}>
        <label className="flex items-center gap-3">
          <input type="checkbox" className="h-5 w-5 accent-orange-700" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <span className="font-bold">新着メールを受信する</span>
        </label>
        <p className="mt-2 text-xs text-stone-500">OFF にすると、次の配信日から新着メールは届きません。商談・面談・契約などの通知メールには影響しません。</p>
      </section>

      <section className={`${card} ${enabled ? "" : "opacity-60"}`}>
        <label className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <input type="checkbox" className="h-4 w-4 accent-orange-700" disabled={!enabled} checked={projectEnabled} onChange={(e) => setProjectEnabled(e.target.checked)} />
          <span className="whitespace-nowrap font-bold">新着案件</span>
          <span className="text-xs text-stone-500">条件を入れない場合は、すべての新着案件をお送りします</span>
        </label>
        <CriteriaFields
          value={project}
          onChange={setProject}
          locations={projectLocations}
          labels={{ skills: "必須スキル", remote: "勤務形態", location: "勤務地", start: "開始時期" }}
          disabled={!enabled || !projectEnabled}
        />
      </section>

      <section className={`${card} ${enabled ? "" : "opacity-60"}`}>
        <label className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <input type="checkbox" className="h-4 w-4 accent-orange-700" disabled={!enabled} checked={engineerEnabled} onChange={(e) => setEngineerEnabled(e.target.checked)} />
          <span className="whitespace-nowrap font-bold">新着人材</span>
          <span className="text-xs text-stone-500">条件を入れない場合は、すべての新着人材をお送りします</span>
        </label>
        <CriteriaFields
          value={engineer}
          onChange={setEngineer}
          locations={engineerLocations}
          labels={{ skills: "スキル", remote: "希望の勤務形態", location: "居住エリア", start: "稼働可能時期" }}
          disabled={!enabled || !engineerEnabled}
        />
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={save} disabled={busy} className="rounded bg-orange-700 px-5 py-2 text-sm font-bold text-white hover:bg-orange-800 disabled:opacity-50">
          {busy ? "保存中…" : "保存する"}
        </button>
        {info && <span className="text-sm text-emerald-700">{info}</span>}
        {error && <span className="text-sm text-red-600">{error}</span>}
      </div>
    </div>
  );
}
