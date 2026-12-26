import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDigest, sendWhatsApp, summarizeJobs } from "./notify";

// A fixed "now" keeps the date maths deterministic: Wed 7 Oct 2026, 00:00 UTC.
const NOW = Date.UTC(2026, 9, 7);

describe("summarizeJobs", () => {
  const row = (
    status: string,
    deadline: string | null = null,
    follow: string | null = null,
  ) => ({ status, deadline, follow_up_date: follow });

  it("buckets upcoming deadlines into weekly windows", () => {
    const { text, summary } = summarizeJobs(
      [
        row("interested", "2026-10-10"), // within 1 week
        row("interested", "2026-10-14"), // exactly 7 days -> still week 1
        row("applied", "2026-10-20"), // week 2
        row("interested", "2026-10-30"), // week 4
        row("interested", "2026-11-20"), // beyond 4 weeks -> not counted
        row("interested", "2026-10-01"), // already passed -> not counted
        row("rejected", "2026-10-09"), // rejected -> excluded
      ],
      NOW,
    );
    expect(text).toContain("- Within 1 week: 2");
    expect(text).toContain("- In 2 weeks: 1");
    expect(text).toContain("- In 3 weeks: 0");
    expect(text).toContain("- In 4 weeks: 1");
    expect(summary.deadlines).toBe(4);
    expect(summary.total).toBe(7);
  });

  it("counts follow-ups due today or overdue, ignoring rejected jobs", () => {
    const { summary, text } = summarizeJobs(
      [
        row("applied", null, "2026-10-07"), // today
        row("applied", null, "2026-10-01"), // overdue
        row("applied", null, "2026-10-08"), // tomorrow -> not yet
        row("rejected", null, "2026-10-01"), // rejected -> excluded
      ],
      NOW,
    );
    expect(summary.followUps).toBe(2);
    expect(text).toContain("Follow-ups due today or overdue: 2");
  });

  it("uses the owner's date, not the server's: 9am in Sydney is still yesterday in UTC", () => {
    const { summary, text } = summarizeJobs(
      [{ ...row("applied", null, "2026-12-27"), title: "Analyst", company: "Acme" }],
      Date.parse("2026-12-26T22:00:00Z"),
    );
    expect(summary.followUps).toBe(1);
    expect(text).toContain("- Analyst, Acme (today)");
  });

  it("names overdue follow-ups and this week's deadlines, soonest first", () => {
    const named = (title: string, deadline: string | null, follow: string | null) => ({
      ...row("applied", deadline, follow),
      title,
      company: "Caf\u00e9 \u2013 Co",
    });
    const { text } = summarizeJobs(
      [
        named("Later", null, "2026-10-05"),
        named("Sooner", null, "2026-10-01"),
        named("Closing", "2026-10-10", null),
        named("Far off", "2026-10-30", null),
      ],
      NOW,
    );
    expect(text.indexOf("Sooner")).toBeLessThan(text.indexOf("Later"));
    expect(text).toContain("- Sooner, Cafe - Co (overdue since 1 Oct)");
    expect(text).toContain("Closing this week:\n- Closing, Cafe - Co (10 Oct)");
    expect(text).not.toContain("Far off");
  });

  it("cuts long lists and long titles, and survives names it cannot print", () => {
    const rows = Array.from({ length: 8 }, () => ({
      ...row("applied", null, "2026-10-01"),
      title: "x".repeat(500),
      company: "",
    }));
    const { text } = summarizeJobs(rows, NOW);
    expect(text).toContain("- and 3 more");
    expect(text.length).toBeLessThan(900);
    const arabic = summarizeJobs(
      [{ ...row("applied", null, "2026-10-01"), title: "\u0645\u062f\u064a\u0631", company: "" }],
      NOW,
    );
    expect(arabic.text).toContain("- Unnamed job (");
  });

  it("lists only the stages that have jobs", () => {
    const { text } = summarizeJobs(
      [row("interested"), row("interested"), row("offer")],
      NOW,
    );
    expect(text).toContain("By stage: Interested 2, Offer 1");
  });
});

describe("buildDigest", () => {
  it("says so plainly when there are no jobs yet", () => {
    const text = buildDigest({
      total: 0,
      byStage: [],
      followUps: 0,
      deadlines: { w1: 0, w2: 0, w3: 0, w4: 0 },
    });
    expect(text).toContain("Saved jobs: 0");
    expect(text).toContain("By stage: none yet");
  });
});

describe("sendWhatsApp", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("refuses to send when the provider is not configured", async () => {
    vi.stubEnv("CALLMEBOT_PHONE", "");
    vi.stubEnv("CALLMEBOT_APIKEY", "");
    const result = await sendWhatsApp("hello");
    expect(result.ok).toBe(false);
  });

  it("strips characters CallMeBot's free tier rejects before sending", async () => {
    vi.stubEnv("CALLMEBOT_PHONE", "61400000000");
    vi.stubEnv("CALLMEBOT_APIKEY", "123456");
    const fetchMock = vi.fn<(url: string | URL) => Promise<Response>>(
      async () =>
        new Response("<p>Message queued. You will receive it in a few seconds.</p>"),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendWhatsApp("🔥 FireHunt — daily update\nSaved jobs: 5");

    expect(result.ok).toBe(true);
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.searchParams.get("phone")).toBe("61400000000");
    expect(url.searchParams.get("apikey")).toBe("123456");
    const sent = url.searchParams.get("text") ?? "";
    expect(sent).not.toMatch(/[^\x09\x0A\x0D\x20-\x7E]/);
    expect(sent).toContain("Saved jobs: 5");
  });

  it("reports failure when the provider does not confirm queueing", async () => {
    vi.stubEnv("CALLMEBOT_PHONE", "61400000000");
    vi.stubEnv("CALLMEBOT_APIKEY", "123456");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Error: invalid apikey")),
    );
    const result = await sendWhatsApp("hi");
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("invalid apikey");
  });

  it("does not mistake 'not sent' for sent, or accept an error status", async () => {
    vi.stubEnv("CALLMEBOT_PHONE", "+61400000000");
    vi.stubEnv("CALLMEBOT_APIKEY", "123456");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Message NOT sent")));
    expect((await sendWhatsApp("hi")).ok).toBe(false);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("queued", { status: 503 })));
    const res = await sendWhatsApp("hi");
    expect(res.ok).toBe(false);
    expect(res.detail).toContain("HTTP 503");
  });

  // The shape of a real reply: it echoes the message, then gives the verdict.
  const reply = (text: string, verdict: string) =>
    `<p>Message to: +61400000000 <p>Text to send: ${text.replace(/\n/g, "%0A").replace(/&/g, "&amp;")}<p><b>${verdict}</b>`;

  it("keeps the reason, not the echo of our own message", async () => {
    vi.stubEnv("CALLMEBOT_PHONE", "61400000000");
    vi.stubEnv("CALLMEBOT_APIKEY", "123456");
    const text = `FireHunt daily update\n\n${"- Analyst, R&D Co\n".repeat(40)}Open your board`;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(reply(text, "Some refusal."))));
    const res = await sendWhatsApp(text);
    expect(res).toEqual({
      ok: false,
      detail: "HTTP 200: Message to: +[phone] Text to send: [message] Some refusal.",
    });
  });

  it("is not fooled by words inside a job title", async () => {
    vi.stubEnv("CALLMEBOT_PHONE", "61400000000");
    vi.stubEnv("CALLMEBOT_APIKEY", "123456");
    const send = async (text: string, verdict: string) => {
      vi.stubGlobal("fetch", vi.fn(async () => new Response(reply(text, verdict))));
      return (await sendWhatsApp(text)).ok;
    };
    expect(await send("- Presentation Designer", "Some refusal.")).toBe(false);
    expect(await send("- Invalid Claims Officer", "Message queued.")).toBe(true);
  });

  it("removes the phone number and key from what it reports", async () => {
    vi.stubEnv("CALLMEBOT_PHONE", "+61400000000");
    vi.stubEnv("CALLMEBOT_APIKEY", "123456");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("To: 61400000000 / +61400000000 apikey 123456 is invalid")),
    );
    const { detail } = await sendWhatsApp("hi");
    expect(detail).not.toMatch(/400000000|123456/);
    expect(detail).toContain("is invalid");
  });
});
