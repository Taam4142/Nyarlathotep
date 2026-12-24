// Clause-reference recognition, shared by the text splitter and the geometric
// line assembler.
//
// It lives in its own leaf module because both need it and neither can import
// the other: extract.ts already depends on pdf.ts, and pdf.ts depends on
// tables.ts, so any clause-ref knowledge held in extract.ts is unreachable from
// the geometry side without a cycle.

/** ASCII (0-9) and Thai (๐-๙, U+0E50–U+0E59) numerals. */
const D = "[0-9๐-๙]";

/**
 * The separating dot, with optional whitespace either side.
 *
 * Real Thai TOR PDFs routinely write clause numbers as "๓ . ๑" rather than
 * "๓.๑" — that is how the text layer comes out of the word processors these
 * documents are authored in. Requiring the dot immediately after the digit made
 * every such sub-clause match only its first component, so ๓.๑ through ๓.๗ all
 * became ref "๓". Found 2026-08-20 against three published Thai government TORs.
 */
const DOT = "\\s*\\.\\s*";

/** A leading clause reference: "3", "3.2", "๓ . ๑๑ . ๒", "ข้อ ๕", "(๑)". */
export const CLAUSE_REF = new RegExp(
  `^(?:(${D}+(?:${DOT}${D}+)*)[.)]?|ข้อ\\s*(${D}+)|\\((${D}+)\\))(?=\\s|$)`,
);

/** Collapse "๓ . ๑" to "๓.๑" so the Ref column stays compact and comparable. */
export const normalizeRef = (ref: string): string => ref.replace(/\s*\.\s*/g, ".");

/**
 * Quantities. A line break can put "90 วัน", "24 VDC" or "4 - 20 mA" at the start of
 * a line, where the number looks like clause 90, 24 or 4. It is a quantity when a
 * unit or a second number follows the bare number (one with a dot or a bracket after
 * it, like "12.", is a clause).
 *
 * Measured 2026-12: 9 false clauses in a TOR of 3 pages, each one cutting the end off
 * the requirement above it ("…ไม่น้อยกว่า" | "90 วัน"). The lists below also have the
 * line starts of public TORs. In doubt a line stays a clause, because a heading that
 * disappears in the row above it is worse than a row that is cut in two.
 */
const UNIT =
  /^\s*(?:%|°|(?:k?v[ad]c|kv|k?va|kvar|[km]w|[kmg]?hz|rpm|[mcμ]m[23]?|m[23]|km|kg|lbs?|psi|[km]pa|[kmgt]b|[kmg]bps|days?|months?|years?|hours?|hrs?)(?![a-z-]))/i;
const UNIT_EXACT = /^\s*(?:mA|dB)(?![A-Za-z-])/; // "9 DB ชั้น 1" is a distribution board
/**
 * These can also begin a heading: "4 Core Switch", "3 kWh Meter", "8 PA System", "5 A
 * spare unit". They are a quantity only after a whole number and with no other Latin
 * word behind them.
 */
const UNIT_OR_WORD =
  /^\s*(?:[vawmg]|pa|hp|btu|kwh|bar|lux|inch|min|sec|ports?|channels?|poles?|phases?|wires?|cores?|sets?|units?)(?=\s*$|\s*[,;:)/]|\s+[^\sa-z])/i;
const THAI_UNIT =
  /^\s*(?:(?:มม|ซม|กม|ตร|ลบ|กก|ก\.ก|ชม|ม|น)\.|มิลลิ|เซนติเมตร|เซ็นติเมตร|กิโล(?:เมตร|กรัม|วัตต์|โวลต์|เฮิร)|(?:เมกะ|กิกะ)(?:วัตต์|เฮิร|ไบต์|บิต|พิกเซล)|เมตร|ตารางเมตร|ลูกบาศก์|นิ้ว|ฟุต|องศา|แอมป์|แอมแปร์|โวลต์|โวลท์|วัตต์|โอห์ม|เฮิร|แรงม้า|เปอร์เซ็นต์|ลิตร|ปอนด์|พิกเซล|(?:พัน|หมื่น|แสน|ล้าน)+(?:บาท|พิกเซล)|รอบ(?=ต่อ|[\s/]|$)|ตัน(?![\u0E00-\u0E7F]))/;
/** Time and money, but not "1 วันที่" (a date) or "5 วัน เวลา และสถานที่" (a heading). */
const TIME =
  /^\s*(?:วัน(?=$|[,;:)/.]|\s(?!\s*เวลา)|ท(?:ำ|ํา)(?:การ|งาน)|นับ|ตั้งแต่|หลัง|ก่อน|ต่อ|ปฏิทิน|แรก|จาก)|เดือน(?!ที่)|ปี(?!งบ|ที่|การ)|ชั่วโมง(?!การ)|นาที|วินาที|บาท)/;
/**
 * Counting words, only as a whole word: "12 ตู้" is a quantity, "12 ตู้ควบคุม" is clause
 * 12. Thai puts a space before a Latin name, so "12 ตู้ MDB" is clause 12 as well.
 */
const COUNTED =
  /^\s*(?:ชุด|ตู้|เครื่อง|ตัว|อัน|จุด|ช่อง|พอร์ต|แผ่น|ฉบับ|เล่ม|ครั้ง|คน|หน้า|เส้น|ม้วน|ท่อน|รายการ|แห่ง|สถานี|คัน|ใบ|ลูก|บาน|หลอด|ดวง|ชั้น|เฟส|สาย|ขั้ว|แกน|คู่|เท่า|งวด|ราย)(?=\s*$|\s*[,;:)/]|\s+[^\sA-Za-z])/;
/** "จำนวน" | "1 ระบบ". With more text after it, it is a heading: "2 ระบบ SCADA". */
const AT_LINE_END = /^\s*(?:ระบบ|งาน|โครงการ|ห้อง|อาคาร)\s*$/;
/** "4 - 20 mA", "600 x 400", "10 ถึง 30 VDC", "3 และ 4" */
const SECOND_NUMBER = /^\s*(?:[x×*~±/,–—-]|ถึง|และ|หรือ)\s*[0-9๐-๙]/i;

function startsWithQuantity(line: string): boolean {
  const m = line.match(/^([0-9๐-๙]+)((?:[.,][0-9๐-๙]+)*)(?=\s)/);
  if (!m) return false;
  const rest = line.slice(m[0].length);
  if ([UNIT, UNIT_EXACT, THAI_UNIT, SECOND_NUMBER].some((re) => re.test(rest))) return true;
  if (/^[0๐]$/.test(m[1])) return true; // "0.8 lagging": no clause starts with 0
  if (m[2].includes(".")) return false; // "2.1 วันส่งมอบ" is clause 2.1
  // Four digits are a year or a size: "2569 เป็นต้นไป"
  return m[1].length > 3 || [UNIT_OR_WORD, TIME, COUNTED, AT_LINE_END].some((re) => re.test(rest));
}

/**
 * The clause reference a line opens with, normalized — or null if it has none.
 * The line's own text is never modified; only the extracted ref is normalized.
 */
export function matchClauseRef(line: string): string | null {
  if (startsWithQuantity(line)) return null;
  const m = line.match(CLAUSE_REF);
  const matched = m && (m[1] || m[2] || m[3]);
  return matched ? normalizeRef(matched) : null;
}

/** Whether a line opens a new numbered clause. */
export const startsWithClauseRef = (line: string): boolean =>
  matchClauseRef(line) !== null;

/**
 * Bullet markers that open a list item: hyphen, the dashes, and the usual
 * glyph bullets. A marker only counts when whitespace follows it, which is what
 * separates a bullet from a minus sign — real TORs write both, often on the
 * same line ("- มีอุณหภูมิในการใช้งาน -๔๐ ถึง ๘๐ องศาเซลเซียส").
 */
const BULLET = /^[-–—•·*▪‣+]\s/;

/**
 * Whether a line opens a new bullet item.
 *
 * Needed alongside startsWithClauseRef because a great many requirements carry
 * no clause number at all: they hang off the clause above as dash-bulleted
 * specification lines, each one a separate requirement to be complied with.
 * Found 2026-08-20 in a real AMR equipment TOR, whose house style is almost
 * entirely bulleted — the three published TORs tested before it were
 * paragraph-style and never exercised this.
 */
export const startsWithBullet = (line: string): boolean => BULLET.test(line);

/** Whether a line starts a new item rather than continuing the one above. */
export const opensNewItem = (line: string): boolean =>
  startsWithClauseRef(line) || startsWithBullet(line);
