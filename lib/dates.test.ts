import { describe, expect, it } from "vitest";
import { addDays, localIsoDate } from "./dates";

describe("localIsoDate", () => {
  it("gives the local date, not the UTC one", () => {
    const nineAmSydney = new Date("2026-12-26T22:00:00Z");
    expect(localIsoDate(nineAmSydney, "Australia/Sydney")).toBe("2026-12-27");
    expect(localIsoDate(nineAmSydney, "UTC")).toBe("2026-12-26");
    expect(localIsoDate(new Date("2027-01-01T02:00:00Z"), "America/New_York")).toBe("2026-12-31");
  });

  it("falls back to UTC for an unknown time zone", () => {
    expect(localIsoDate(new Date("2026-12-26T22:00:00Z"), "Mars/Base")).toBe("2026-12-26");
  });
});

describe("addDays", () => {
  it("crosses months, years and clock changes", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-10-03", 2)).toBe("2026-10-05"); // Sydney clocks change on the 4th
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});
