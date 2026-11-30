import { CALCULATORS, type CalculatorKind } from "@/lib/calculators";
import { DEFENSE_TAX_DEFAULT_BASE, surtax, surtaxRates } from "@/lib/calc-math";
import { BONUS_EXAMPLE, bonusTedori } from "@/lib/bonus-tedori";
import { CHILD_ALLOWANCE_AMOUNTS, CHILD_ALLOWANCE_NEXT_PAYMENT } from "@/lib/child-allowance";
import { DENKI_GAS_DEFAULT, DENKI_GAS_MONTHS, WINTER_RATIO, denkiGasDiscount, inputFromDecember } from "@/lib/denki-gas-discount";
import { FURUSATO_FAMILIES, furusatoEasy } from "@/lib/furusato-easy";
import { IKUKYU_EXAMPLE, ikukyuKyufu } from "@/lib/ikukyu-kyufu";
import { KOGAKU_PERIOD, kogaku } from "@/lib/kogaku-ryoyohi";
import { PENSION_SUPPORT, PENSION_SUPPORT_EXAMPLES, pensionSupport } from "@/lib/pension-support-benefit";

/**
 * 計算ツールの「問いと答え」（2026-11-30 GEO。検索と AI の回答から来てもらうため）。
 * 題名＝検索される問い＋答えの数字、ページの最初の文＝いちばん多い場合の答え。数字はすべて各計算機の lib の例の値から
 * ビルドのときに出す（手で書かない）。llms.txt（app/llms.txt/route.ts）の「よくある問いの答え」にも使う。
 *
 * 児童手当（/tools/child-allowance）はページを変えない（2026-11-30 チーム決定: 来訪のある唯一のページなので守る）。
 * ここでは llms.txt の1行の答えだけを持ち、heading・title は使わない。
 */
export type ToolAnswer = {
  /** ページの H1（検索される問いの形） */
  heading: string;
  /** <title>（問い＋答えの数字） */
  title: string;
  /** いちばん多い場合の答え（ページの最初の文・llms.txt の1行） */
  answer: string;
  /** meta description */
  description: string;
};

/** 201000 → "20万1,000円"、4484 → "4,484円"（整数に丸める） */
export function manJa(value: number): string {
  const v = Math.round(value);
  const man = Math.floor(v / 10000);
  const rest = v % 10000;
  if (man === 0) return `${rest.toLocaleString("ja-JP")}円`;
  return rest ? `${man.toLocaleString("ja-JP")}万${rest.toLocaleString("ja-JP")}円` : `${man.toLocaleString("ja-JP")}万円`;
}

const pct = (rate: number) => `${Math.round(rate * 1000) / 10}%`;

/** ふるさと納税の「かんたん」の目安（総務省の目安表と同じ前提。1,000円未満切り捨て） */
export function furusatoRounded(salary: number, familyKey: (typeof FURUSATO_FAMILIES)[number]["key"]): number {
  const family = FURUSATO_FAMILIES.find((f) => f.key === familyKey)!.family;
  return furusatoEasy({ salary, ...family })?.rounded ?? 0;
}

function ikukyu(): ToolAnswer {
  const ex = ikukyuKyufu(IKUKYU_EXAMPLE);
  const monthly = manJa(IKUKYU_EXAMPLE.monthly);
  const answer = `育休前の月給が${monthly}なら、育休の最初の6か月は1か月あたり${manJa(ex.firstMonthly)}、7か月目からは${manJa(ex.laterMonthly)}が育児休業給付金の目安です。`;
  return {
    heading: "育休中にもらえるお金はいくら？ 育児休業給付金を月給から計算",
    title: `育休中の給付金はいくら？ 月給${monthly}なら最初の6か月は月${manJa(ex.firstMonthly)}`,
    answer,
    description: `${answer}条件に合えば最初の28日分に出生後休業支援給付金${manJa(ex.shussei)}が上乗せされます。月給と育休の長さから、あなたの場合の額を計算できます（2026年8月1日からの上限額）。`,
  };
}

function bonus(): ToolAnswer {
  const ex = bonusTedori(BONUS_EXAMPLE);
  const answer = `冬のボーナスが額面${manJa(BONUS_EXAMPLE.bonus)}なら、手取りは${manJa(ex.takeHome)}です（前月の給与が社会保険料を引いて${manJa(BONUS_EXAMPLE.prevNet)}、扶養0人、東京都の協会けんぽ、40歳未満の場合）。`;
  return {
    heading: "冬のボーナスの手取りはいくら？ 社会保険料と所得税を引いた額を計算",
    title: `冬のボーナスの手取りはいくら？ 額面${manJa(BONUS_EXAMPLE.bonus)}なら${manJa(ex.takeHome)}`,
    answer,
    description: `${answer}額面・前月の給与・扶養の数・年齢・都道府県から、2026年度の料率と令和8年分の国税庁の表で手取りと内訳を計算できます。`,
  };
}

function furusato(): ToolAnswer {
  const single = furusatoRounded(5_000_000, "single");
  const couple = furusatoRounded(5_000_000, "couple");
  const answer = `年収500万円なら、自己負担2,000円で済むふるさと納税の上限の目安は、独身・共働き（子どもなし）で${manJa(single)}、夫婦（配偶者の収入なし）で${manJa(couple)}です（2026年の寄附。給与収入だけ・社会保険料は年収の15%として総務省の式で計算）。`;
  return {
    heading: "ふるさと納税の上限額はいくら？ 年収と家族構成から計算",
    title: `ふるさと納税の上限はいくら？ 年収500万円の独身なら${manJa(single)}`,
    answer,
    description: `${answer}年収と家族構成を選ぶか、住民税決定通知書の所得割額を入れると、あなたの上限の目安を計算できます。`,
  };
}

function defenseTax(): ToolAnswer {
  const r2027 = surtaxRates(2027);
  const before = surtax(DEFENSE_TAX_DEFAULT_BASE, 2026).total;
  const after = surtax(DEFENSE_TAX_DEFAULT_BASE, 2027).total;
  const answer = `防衛特別所得税は2027年（令和9年）分の所得税から始まり、税額は基準所得税額の${pct(r2027.defense)}です。`;
  const second = `同じ年から復興特別所得税が${pct(surtaxRates(2026).reconstruction)}から${pct(r2027.reconstruction)}に下がるため、2037年分までは合計の額が変わりません（所得税額${manJa(DEFENSE_TAX_DEFAULT_BASE)}なら、2026年分は${manJa(before)}、2027年分も${manJa(after)}）。`;
  return {
    heading: "防衛特別所得税はいつから？ いくら？ 年ごとの税額を計算",
    title: `防衛特別所得税はいつから・いくら？ 2027年分から所得税額の${pct(r2027.defense)}`,
    answer: `${answer}${second}`,
    description: `${answer}${second}所得税額から、年ごとの税額を計算できます。`,
  };
}

function denkiGas(): ToolAnswer {
  const ex = denkiGasDiscount(inputFromDecember(DENKI_GAS_DEFAULT.electricity, DENKI_GAS_DEFAULT.gas));
  const [dec, , feb] = DENKI_GAS_MONTHS;
  const usage = `電気${DENKI_GAS_DEFAULT.electricity}kWh・都市ガス${DENKI_GAS_DEFAULT.gas}㎥`;
  const answer = `12月に${usage}を使い、1月・2月は12月の${WINTER_RATIO}倍使う家なら、国の電気・ガス料金支援で${dec.label}から${feb.label}までの3か月に${manJa(ex.total)}安くなります（電気${manJa(ex.electricity)}、都市ガス${manJa(ex.gas)}）。申請は要りません。`;
  return {
    heading: "冬の電気代・ガス代は国の支援でいくら安くなる？ 使用量から計算",
    title: `冬の電気代・ガス代はいくら安くなる？ ${usage}なら3か月で${manJa(ex.total)}`,
    answer,
    description: `${answer}検針票の12月の使用量から、月ごとの値引き額と3か月の合計を計算できます。`,
  };
}

function kogakuAnswer(): ToolAnswer {
  const ex = kogaku({ age: "under70", band: "u", totalMedical: 1_000_000 });
  const answer = `69歳までで${ex.band.label}の人は、1か月の総医療費が100万円なら、自己負担の上限（高額療養費）は${manJa(ex.cap)}です（${KOGAKU_PERIOD.from}から${KOGAKU_PERIOD.to}まで）。`;
  return {
    heading: "医療費が高額になったら月いくらまで？ 高額療養費の上限を年収で計算",
    title: `高額療養費は月いくらまで？ ${ex.band.label}で医療費100万円なら${manJa(ex.cap)}`,
    answer,
    description: `${answer}年齢と年収の区分から、1か月の上限、4か月目からの額、年間の上限を計算できます。`,
  };
}

function pension(): ToolAnswer {
  const example = PENSION_SUPPORT_EXAMPLES[0];
  const r = pensionSupport(example.input);
  const answer = `保険料を40年すべて納めた老齢の人で、世帯全員が住民税非課税、前年の年金収入が70万円（ほかの所得なし・昭和31年4月2日以後生まれ）なら、${PENSION_SUPPORT.fiscalYear}の年金生活者支援給付金は月${manJa(r.monthly ?? 0)}、2か月分の1回の支払いで${manJa(r.perPayment ?? 0)}、1年分で${manJa(r.annual ?? 0)}です。`;
  return {
    heading: "年金生活者支援給付金はもらえる？ いくら？ 対象かどうかと金額を計算",
    title: `年金生活者支援給付金はいくら？ 40年納めた人は月${manJa(r.monthly ?? 0)}（${PENSION_SUPPORT.fiscalYear}）`,
    answer,
    description: `${answer}年金の種類・世帯の住民税・前年の収入・納めた年数から、対象かどうかの目安と金額を計算できます。`,
  };
}

/** 児童手当は llms.txt の1行だけ（ページは変えない） */
function childAllowanceAnswer(): ToolAnswer {
  const A = CHILD_ALLOWANCE_AMOUNTS;
  const pay = CHILD_ALLOWANCE_NEXT_PAYMENT;
  const answer = `児童手当は、第1子・第2子が3歳未満で月${manJa(A.under3)}、3歳から高校生年代までで月${manJa(A.from3)}、第3子以降は年齢に関係なく月${manJa(A.third)}です。所得制限はなく、${pay.year}年${pay.month}月の支給は${pay.month - 2}月・${pay.month - 1}月分の2か月分です。`;
  return { heading: CALCULATORS["child-allowance"].title, title: CALCULATORS["child-allowance"].title, answer, description: CALCULATORS["child-allowance"].description };
}

export const TOOL_ANSWERS: Record<CalculatorKind, ToolAnswer> = {
  "defense-tax": defenseTax(),
  "furusato-limit": furusato(),
  "child-allowance": childAllowanceAnswer(),
  "pension-support-benefit": pension(),
  "denki-gas-discount": denkiGas(),
  "kogaku-ryoyohi": kogakuAnswer(),
  "bonus-tedori": bonus(),
  "ikukyu-kyufu": ikukyu(),
};

/** llms.txt の問いの形（児童手当はページの題名に合わせた問い） */
export const TOOL_QUESTIONS: Record<CalculatorKind, string> = {
  "defense-tax": "防衛特別所得税はいつから？ いくら？",
  "furusato-limit": "ふるさと納税の上限額はいくら？",
  "child-allowance": "児童手当はいくら？ 12月の支給は？",
  "pension-support-benefit": "年金生活者支援給付金はもらえる？ いくら？",
  "denki-gas-discount": "冬の電気代・ガス代は国の支援でいくら安くなる？",
  "kogaku-ryoyohi": "医療費が高額になったら月いくらまで？（高額療養費）",
  "bonus-tedori": "冬のボーナスの手取りはいくら？",
  "ikukyu-kyufu": "育休中にもらえるお金はいくら？",
};
