import { describe, it, expect } from "vitest";
import { assessTextQuality } from "./textquality";

describe("assessTextQuality", () => {
  it("accepts normal Thai text", () => {
    const q = assessTextQuality(
      "๓.๑ ระบบควบคุมต้องใช้ PLC ยี่ห้อ Siemens รุ่น S7-1500 พร้อมจอ HMI",
    );
    expect(q.usable).toBe(true);
  });

  it("accepts normal English text", () => {
    expect(
      assessTextQuality("3.1 The control system shall use a Siemens S7-1500 PLC.")
        .usable,
    ).toBe(true);
  });

  it("rejects empty or near-empty text", () => {
    expect(assessTextQuality("").usable).toBe(false);
    expect(assessTextQuality("   \n\t ").usable).toBe(false);
    expect(assessTextQuality("hi").usable).toBe(false); // < 8 chars
  });

  it("rejects replacement-character-heavy text (broken encoding)", () => {
    const q = assessTextQuality("���� ก���� ���ม���� ����");
    expect(q.usable).toBe(false);
    expect(q.reason).toMatch(/unreadable/);
  });

  it("rejects symbol/gibberish text with almost no letters", () => {
    const q = assessTextQuality("◊◊◊ |¶§ ™•—– …▯▯▯ ‡‡ ¤¤¤ ‰‰");
    expect(q.usable).toBe(false);
    expect(q.reason).toMatch(/garbled/);
  });

  it("tolerates a little punctuation/whitespace noise", () => {
    expect(
      assessTextQuality("ข้อ ๕.๒  —  อุปกรณ์ต้องได้มาตรฐาน IP54 (กันน้ำ/ฝุ่น)").usable,
    ).toBe(true);
  });

  it("rejects a text layer with damaged Thai marks", () => {
    expect(assessTextQuality("1.1 ตู้ควบคุมต้องกันน้ำได้ไม่ต\u0011ากว่า IP65").usable).toBe(false);
    expect(assessTextQuality("1.1 ตู้ควบคุมต้องกันน้ำได้ไม่ต\uF70Aากว่า IP65").usable).toBe(false);
  });

  // Five ways in which the text of public TORs is wrong, while the page looks right.
  it.each([
    "1.1 ผู้รับจ้างต้องท าตามข้อก าหนด จ านวน 1 ชุด",
    "1.1 ต้องเป็นไปตามข้อกาหนด จานวน 1 ชุด",
    "1.1 เครื่องสูบน้า จ้านวน 1 เครื่อง ตามข้อก้าหนด",
    "1.1 งำนติดตั้งระบบ รำคำไม่เกิน 50,000 บำท",
    "1.1 ผูรับจางตองปรับปรุงระบบไฟฟา",
  ])("rejects Thai with wrong letters: %s", (text) => {
    expect(assessTextQuality(text)).toMatchObject({ usable: false, thaiOnly: true });
  });

  it("accepts the same words when they are right, with ำ as one character or as two", () => {
    const right = "ข้อกำหนด จำนวน การดำเนินงาน สำหรับผู้รับจ้าง ผู้ว่าจ้าง ระบบไฟฟ้า 500 บาท ผูกพัน";
    expect(assessTextQuality(right).usable).toBe(true);
    expect(assessTextQuality(right.replace(/ำ/g, "\u0E4D\u0E32")).usable).toBe(true);
  });

  it("accepts Symbol bullets, which are private characters too", () => {
    expect(
      assessTextQuality("\uF0B7 ตู้ควบคุมแบบติดผนัง\n\uF0B7 สายไฟตามมาตรฐาน มอก.\n\uF0A7 ท่อร้อยสาย").usable,
    ).toBe(true);
  });
});
