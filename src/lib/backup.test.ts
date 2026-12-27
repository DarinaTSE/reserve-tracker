import { describe, expect, it } from "vitest";
import { backupState } from "./backup";

const now = new Date("2026-12-28T05:00:00Z");

describe("backupState", () => {
  it("нет даты — тревога «копий не было»", () => {
    expect(backupState(null, now).level).toBe("none");
    expect(backupState(undefined, now).level).toBe("none");
  });
  it("свежая копия — ok, дата в тексте", () => {
    const s = backupState("2026-12-27T21:00:00Z", now);
    expect(s.level).toBe("ok");
    expect(s.text).toContain("28.12.2026");
  });
  it("копия старше 36 часов — stale", () => {
    expect(backupState("2026-12-26T05:00:00Z", now).level).toBe("stale");
  });
  it("ровно 36 часов — ещё ok", () => {
    expect(backupState("2026-12-26T17:00:00Z", now).level).toBe("ok");
  });
});
