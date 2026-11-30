"use client";

import { useEffect } from "react";

/**
 * 記事ページの見た目の A/B（lib/design-ab.ts）の「答えカード」側だけ: 長い章は最初の段落だけ見せて「続きを読む」でたたむ。
 * 文は消さない（同じ HTML の要素に class を付けて隠すだけ。押せば全部出る。ページ内のリンクで飛んだ先の章はたたまない）。
 * 今の見た目（data-dz="cur"）・ロボットでは何もしない。最初の章と、いま画面に見えている章はたたまない（画面がずれないように）。
 */
const FOLD_MIN_PX = 560;

export default function DesignFold() {
  useEffect(() => {
    try {
      if (document.documentElement.getAttribute("data-dz") !== "ans") return;
      const root = document.getElementById("nr-body");
      if (!root) return;
      const heads = Array.from(root.querySelectorAll<HTMLElement>("article.nr-prose > h2[id^='sec-']"));
      const viewBottom = window.scrollY + window.innerHeight;
      const hash = decodeURIComponent(location.hash.slice(1));
      heads.slice(1).forEach((h2) => {
        const parts: HTMLElement[] = [];
        let el = h2.nextElementSibling as HTMLElement | null;
        while (el && el.tagName !== "H2") {
          parts.push(el);
          el = el.nextElementSibling as HTMLElement | null;
        }
        // 章の最初の要素（ふつうは答えの段落）は見せる。それが長すぎる章はたたまない
        const first = parts[0];
        if (!first || first.getBoundingClientRect().height > 480) return;
        const hidden = parts.slice(1);
        if (hidden.length === 0 || h2.getBoundingClientRect().top + window.scrollY < viewBottom) return;
        if (hidden.some((p) => p.matches("iframe, ins, [data-aff-pos]") || p.querySelector("iframe, ins, [data-aff-pos]"))) return;
        if (hash && hidden.some((p) => p.id === hash || p.querySelector(`[id="${CSS.escape(hash)}"]`))) return;
        const height = hidden.reduce((sum, p) => sum + p.getBoundingClientRect().height, 0);
        if (height < FOLD_MIN_PX) return;
        hidden.forEach((p) => p.classList.add("dz-folded"));
        const button = document.createElement("button");
        button.type = "button";
        button.className = "dz-more";
        button.textContent = "続きを読む";
        button.setAttribute("aria-expanded", "false");
        button.addEventListener("click", () => {
          hidden.forEach((p) => p.classList.remove("dz-folded"));
          button.remove();
        });
        (hidden[hidden.length - 1] as HTMLElement).after(button);
      });
      const openAll = () => {
        root.querySelectorAll(".dz-folded").forEach((p) => p.classList.remove("dz-folded"));
        root.querySelectorAll(".dz-more").forEach((b) => b.remove());
      };
      window.addEventListener("hashchange", openAll);
      return () => window.removeEventListener("hashchange", openAll);
    } catch {
      return;
    }
  }, []);
  return null;
}
