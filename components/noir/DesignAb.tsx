import type { DzFigures, DzStat } from "@/lib/design-ab";

/**
 * 記事ページの見た目の A/B（lib/design-ab.ts）の「答えカード」側だけで見せる図。
 * どれも .dz-only で、<html data-dz="ans"> のときだけ見える（今の見た目・ロボットには出ない。描画前に決まるので画面はずれない）。
 * 中身は要点・本文・すぐにできることに書かれた数字と日付をそのまま並べたもの。読み上げでは同じことを2回聞かせないよう aria-hidden にする。
 */

const tone = (s: DzStat) => (/円/.test(s.unit) ? "money" : /%|倍/.test(s.unit) ? "rate" : "count");

/** 答えカードの中: 大きな数字（最大2つ）と期限 */
export function DzCardExtras({ figures }: { figures: DzFigures }) {
  if (figures.stats.length === 0 && !figures.deadline) return null;
  return (
    <div className="dz-only dz-extra" aria-hidden="true">
      {figures.stats.length > 0 && (
        <div className="dz-stats">
          {figures.stats.map((s) => (
            <div key={s.value + s.unit} className={`dz-stat dz-t-${tone(s)}`}>
              <b>
                {s.value}
                <i>{s.unit}</i>
              </b>
              <span>{s.label}</span>
            </div>
          ))}
        </div>
      )}
      {figures.deadline && (
        <p className="dz-deadline">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 7v5l3 2M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z" />
          </svg>
          期限・時期 <b>{figures.deadline}</b>
        </p>
      )}
    </div>
  );
}

/** 本文の前: 数字の表の横棒グラフと、これまでの流れ（数字・日付のある記事だけ） */
export function DzFigureBlock({ figures }: { figures: DzFigures }) {
  const { bars, timeline } = figures;
  if (!bars && timeline.length === 0) return null;
  const max = bars ? Math.max(...bars.rows.map((r) => r.value)) : 1;
  return (
    <div className="dz-only dz-figs" aria-hidden="true">
      {bars && (
        <figure className="dz-chart">
          <figcaption>{bars.title}</figcaption>
          <ul>
            {bars.rows.map((r) => (
              <li key={r.label + r.text}>
                <span className="dz-lbl">{r.label}</span>
                <span className="dz-bar">
                  <i style={{ width: `${Math.max(3, (r.value / max) * 100)}%` }} />
                </span>
                <span className="dz-val">{r.text}</span>
              </li>
            ))}
          </ul>
        </figure>
      )}
      {timeline.length > 0 && (
        <div className="dz-time">
          <p className="dz-time-h">これまでの流れ</p>
          <ol>
            {timeline.map((t) => (
              <li key={t.date}>
                <span className="dz-date">{t.date}</span>
                <span>{t.text}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
