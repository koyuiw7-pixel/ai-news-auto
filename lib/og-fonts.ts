import path from "node:path";
import { readFileShared } from "@/lib/content-fs";

/**
 * 画像（カバー・カード・朝のまとめのシェア画像・表紙の写真）を描くときのフォント。isolate の中で1組だけ持つ。
 *
 * satori（next/og）は、渡された fonts の配列ごとに中身を解析して覚えておく（配列が同じなら解析は1回）。
 * 以前は描く画面ごとに別の配列を作り（表紙の写真は描くたびに新しい配列）、さらにフォントの中身も読むたびに写していたため、
 * 1つの isolate に 12MB のフォントの写しと解析結果（1組 30MB 前後）が何組も積もり、Workers の 128MB を超えて
 * カバーの描画が落ちていた（exceededMemory。2026-11-26〜29 に 1日 2〜15 件）。
 * 中身は今までと同じフォント・同じ名前・同じ太さ・同じ順番なので、描かれる画像は変わらない。
 * 読み終わった「値」だけを置く（読み込み中の Promise はリクエストをまたいで置かない。cloudflare/shared-load.ts と同じ考え）
 */
export type OgFont = { name: string; data: Buffer; weight: 400 | 700 | 900 };

const FONT_DIR = path.join(process.cwd(), "assets", "fonts");

let full: OgFont[] | null = null;
let bold: OgFont[] | null = null;

function read(name: string): Buffer {
  return readFileShared(path.join(FONT_DIR, name));
}

/** 極太・太字の Noto Sans JP と Dela Gothic One（カバー・カード・朝のまとめの画像） */
export function ogFonts(): OgFont[] {
  full ??= [
    { name: "Noto", data: read("NotoSansJP-Black.otf"), weight: 900 },
    { name: "Noto", data: read("NotoSansJP-Bold.otf"), weight: 700 },
    { name: "Dela", data: read("DelaGothicOne-Regular.ttf"), weight: 400 },
  ];
  return full;
}

/** 太字の Noto Sans JP だけ（表紙の写真 /cover/<slug>/photo。今までどおり1書体だけ渡す） */
export function ogBoldFont(): OgFont[] {
  // 太字の中身は ogFonts() と同じものを指す（読み込みは1回）
  bold ??= [{ name: "Noto", data: (full ?? ogFonts())[1].data, weight: 700 }];
  return bold;
}
