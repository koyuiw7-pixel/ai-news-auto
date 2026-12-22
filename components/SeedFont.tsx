/**
 * サイトの書体 LINE Seed JP（2026-12-22。読みやすい丸みのあるゴシック）。components/noir/NoirFonts.tsx と同じく、
 * Google Fonts の text= でそのページに出る文字だけを読み、描画は止めない。届くまでは端末の書体で出す。
 * 使うのは .seed を付けた所だけ。文字が足りないと1文だけ書体が混ざるので、text に出す文字を全部渡す。
 */
export function seedFontHref(text: string): string {
  const glyphs = [...new Set(text.replace(/\s/g, ""))].sort().join("");
  return `https://fonts.googleapis.com/css2?family=LINE+Seed+JP:wght@700;800&display=swap&text=${encodeURIComponent(glyphs)}`;
}

export default function SeedFont({ text }: { text: string }) {
  const href = seedFontHref(text);
  const script = `try{var d=document,h=d.head,c=d.createElement("link");c.rel="preconnect";c.href="https://fonts.gstatic.com";c.crossOrigin="";h.appendChild(c);var l=d.createElement("link");l.rel="stylesheet";l.href=${JSON.stringify(href)};h.appendChild(l)}catch(e){}`;
  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}
