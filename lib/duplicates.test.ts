import { describe, expect, it } from "vitest";
import { duplicateFinder, jobUrlKey } from "./duplicates";
import type { Job } from "./jobs";

const job = (over: Partial<Job>): Job => ({
  id: "1",
  title: "Data Analyst",
  company: "Acme",
  country: "Qatar",
  url: "",
  salary: "",
  status: "interested",
  notes: "",
  dateAdded: "2026-10-01T00:00:00Z",
  ...over,
});

describe("jobUrlKey", () => {
  it.each([
    ["https://www.linkedin.com/jobs/view/data-analyst-at-acme-4012345678/?trk=x", "https://linkedin.com/jobs/search/?currentJobId=4012345678&geoId=9"],
    ["https://www.adzuna.com.au/land/ad/123?se=abc&v=1", "https://www.adzuna.com.au/details/123?se=zzz"],
    ["https://jooble.org/jdp/-4845?ckey=analyst&pos=3", "https://qa.jooble.org/desc/-4845"],
    ["https://acme.com/careers/7/?utm_source=x#apply", "http://www.acme.com/careers/7"],
  ])("treats %s and %s as one posting", (a, b) => {
    expect(jobUrlKey(a)).toBe(jobUrlKey(b));
    expect(jobUrlKey(a)).not.toBe("");
  });

  it.each([
    ["https://acme.com/job?id=1", "https://acme.com/job?id=2"],
    ["https://acme.com/#/job/1", "https://acme.com/#/job/2"],
    ["https://jooble.org/jdp/4845", "https://jooble.org/jdp/-4845"],
  ])("keeps %s and %s apart", (a, b) => {
    expect(jobUrlKey(a)).not.toBe(jobUrlKey(b));
  });

  it("ignores blanks and things that are not web links", () => {
    for (const bad of ["", "  ", "not a link", "javascript:alert(1)"]) expect(jobUrlKey(bad)).toBe("");
  });
});

describe("duplicateFinder", () => {
  const find = duplicateFinder([
    job({ id: "a", url: "https://acme.com/1" }),
    job({ id: "b", title: "Chef", company: "" }),
  ]);

  it("finds the same link even when the title differs", () => {
    expect(find(job({ title: "Other", url: "https://acme.com/1?utm_source=mail" }))).toMatchObject({
      kind: "same",
      job: { id: "a" },
    });
  });

  it("only calls it similar when title, company and country all match", () => {
    expect(find(job({ title: " data  ANALYST ", url: "https://acme.com/2" }))?.kind).toBe("similar");
    expect(find(job({ country: "Oman" }))).toBeNull();
    expect(find(job({ company: "Beta" }))).toBeNull();
  });

  it("does not treat two unnamed employers as the same one", () => {
    const unnamed = job({ company: "Unknown company" });
    expect(duplicateFinder([unnamed])(unnamed)).toBeNull();
  });

  it("never matches on a blank company or blank link", () => {
    expect(find(job({ title: "Chef", company: "" }))).toBeNull();
  });
});
