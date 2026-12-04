import { describe, expect, it } from "vitest";
import {
  brusselsDay,
  brusselsStart,
  dayBefore,
  hourOf,
  hourStart,
  nextBrusselsDay,
  utcDaysOf,
} from "../judge-time.ts";

const start = (day: string) => new Date(brusselsStart(day)).toISOString();

describe("the comparer's times: Europe/Brussels days, UTC days, hours", () => {
  it("starts a day at local midnight: 23:00 UTC of the day before in winter, 22:00 UTC in summer", () => {
    expect(start("2026-12-05")).toBe("2026-12-04T23:00:00.000Z");
    expect(start("2026-07-01")).toBe("2026-06-30T22:00:00.000Z");
  });

  it("follows the clocks' change: the day of 29 March 2026 has 23 hours, that of 25 October 25", () => {
    expect(start("2026-03-29")).toBe("2026-03-28T23:00:00.000Z");
    expect(start("2026-03-30")).toBe("2026-03-29T22:00:00.000Z");
    expect(start("2026-10-25")).toBe("2026-10-24T22:00:00.000Z");
    expect(start("2026-10-26")).toBe("2026-10-25T23:00:00.000Z");
  });

  it("names the day after, and the day an instant lies in, in Brussels", () => {
    expect(nextBrusselsDay("2026-12-05")).toBe("2026-12-06");
    expect(nextBrusselsDay("2026-03-29")).toBe("2026-03-30");
    expect(nextBrusselsDay("2026-10-25")).toBe("2026-10-26");
    expect(nextBrusselsDay("2026-12-31")).toBe("2027-01-01");
    expect(brusselsDay("2026-12-04T22:59:59.999Z")).toBe("2026-12-04");
    expect(brusselsDay("2026-12-04T23:00:00.000Z")).toBe("2026-12-05");
  });

  it("gives the two UTC days a Brussels day overlaps, the day's last instant included", () => {
    expect(utcDaysOf("2026-12-05")).toEqual(["2026-12-04", "2026-12-05"]);
    expect(utcDaysOf("2026-07-01")).toEqual(["2026-06-30", "2026-07-01"]);
    expect(utcDaysOf("2026-10-25")).toEqual(["2026-10-24", "2026-10-25"]);
  });

  it("cuts an instant to its hour, and names the UTC day before a run's hour", () => {
    expect(hourOf("2026-12-05T10:30:15.250Z")).toBe("2026-12-05T10");
    expect(hourStart("2026-12-05T10:30:15.250Z")).toBe("2026-12-05T10:00:00.000Z");
    expect(dayBefore("2026-12-05T10")).toBe("2026-12-04");
    expect(dayBefore("2026-12-01T00")).toBe("2026-11-30");
  });
});
