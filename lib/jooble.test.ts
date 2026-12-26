import { describe, expect, it } from "vitest";
import { mapJoobleResults } from "./jooble";

describe("mapJoobleResults", () => {
  it("keeps jobs apart when their long ids round to the same number", () => {
    // What Jooble sends, read the way fetch() reads it.
    const jobs = JSON.parse(`[
      {"id": 7551208527151113041, "link": "https://jooble.org/jdp/7551208527151113041"},
      {"id": 7551208527151113042, "link": "https://jooble.org/jdp/7551208527151113042"}
    ]`);
    expect(jobs[0].id).toBe(jobs[1].id); // the trap
    const [a, b] = mapJoobleResults(jobs);
    expect(a.externalId).not.toBe(b.externalId);
  });

  it("still gives every result an id when the link or id is missing", () => {
    expect(mapJoobleResults([{ id: 5 }, {}]).map((r) => r.externalId)).toEqual(["5", "jooble-1"]);
  });
});
