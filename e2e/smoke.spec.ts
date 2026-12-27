import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/** Serious accessibility problems on the page as it is now, in readable form. */
async function accessibilityProblems(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  return violations.flatMap((v) =>
    v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} ${n.any[0]?.message ?? ""}`),
  );
}

const fitsTheScreen = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function addJob(page: Page, title: string, company: string, url = "") {
  await page.getByRole("button", { name: "+ Add a job" }).click();
  await page.getByLabel("Job title *").fill(title);
  await page.getByLabel("Company *").fill(company);
  await page.getByLabel("Job link").fill(url);
}

test("the demo opens and shows a sample fit analysis", async ({ page }) => {
  const crashes: string[] = [];
  page.on("pageerror", (e) => crashes.push(e.message));
  await page.goto("/?demo=1");
  await expect(page.getByText("Demo mode")).toBeVisible();
  await page.locator("article", { hasText: "Northwind Labs" }).getByRole("button", { name: "✨ Analyze fit" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await accessibilityProblems(page)).toEqual([]);
  expect(await fitsTheScreen(page)).toBe(true);
  expect(crashes).toEqual([]);
});

test("a saved job is still there after a refresh", async ({ page }) => {
  await page.goto("/");
  await addJob(page, "Data Analyst", "Example Co");
  await page.getByRole("button", { name: "Save job" }).click();
  await expect(page.getByRole("heading", { name: "Data Analyst" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Data Analyst" })).toBeVisible();
});

test("deleting a job asks first", async ({ page }) => {
  await page.goto("/");
  await addJob(page, "Data Analyst", "Example Co");
  await page.getByRole("button", { name: "Save job" }).click();
  const card = page.getByRole("heading", { name: "Data Analyst" });
  page.once("dialog", (d) => void d.dismiss());
  await page.getByRole("button", { name: "Delete job" }).click();
  await expect(card).toBeVisible();
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Delete job" }).click();
  await expect(card).toHaveCount(0);
});

test("adding the same posting twice shows a warning but doesn't block it", async ({ page }) => {
  await page.goto("/");
  await addJob(page, "Data Analyst", "Example Co", "https://example.com/jobs/7");
  await page.getByRole("button", { name: "Save job" }).click();
  await addJob(page, "Analyst", "Example", "https://example.com/jobs/7?utm_source=mail");
  await expect(page.getByText("This posting is already on your board")).toBeVisible();
  await page.getByRole("button", { name: "Save anyway" }).click();
  await expect(page.getByRole("heading", { name: "Analyst", exact: true })).toBeVisible();
});

test("search results already on the board are marked", async ({ page }) => {
  const result = (id: string, title: string) => ({
    externalId: id, title, company: "Example Co", location: "Doha", url: `https://example.com/${id}`,
    salary: "", description: "",
  });
  await page.route("**/api/jooble*", (route) =>
    route.fulfill({ json: { results: [result("1", "Analyst"), result("2", "Analyst"), result("3", "Chef")], count: 3 } }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "🔎 Search jobs" }).click();
  await page.locator("form").getByRole("button", { name: "🔎 Search jobs" }).click();
  await page.getByRole("button", { name: "+ Add to board" }).first().click();
  await expect(page.getByRole("button", { name: "On your board ✓" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "+ Add anyway" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "+ Add to board" })).toHaveCount(1);
  expect(await accessibilityProblems(page)).toEqual([]);
  expect(await fitsTheScreen(page)).toBe(true);
});

test("every tab is readable, labelled and fits the screen", async ({ page }) => {
  await page.goto("/?demo=1");
  for (const tab of ["Jobs", "CVs", "Insights"]) {
    await page.getByRole("button", { name: tab, exact: true }).click();
    expect.soft(await accessibilityProblems(page), tab).toEqual([]);
    expect.soft(await fitsTheScreen(page), `${tab} fits`).toBe(true);
  }
  await page.goto("/");
  await page.getByRole("button", { name: "+ Add a job" }).click();
  expect.soft(await accessibilityProblems(page), "add form").toEqual([]);
  await page.getByRole("button", { name: "CVs", exact: true }).click();
  expect.soft(await accessibilityProblems(page), "own CVs").toEqual([]);
});

test("the app can be installed on a phone", async ({ page, request }) => {
  await page.goto("/");
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  const manifest = await (await request.get(href!)).json();
  expect(manifest.display).toBe("standalone");
  for (const icon of manifest.icons) {
    expect((await request.get(icon.src)).headers()["content-type"]).toBe("image/png");
  }
});

test("a push message is shown as a notification", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["notifications"], { origin: baseURL });
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;
  });
  // Write down what the worker asks the browser to show. Whether it then appears on
  // screen is up to the system, and a CI machine has no notification area.
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await worker.evaluate(() => {
    const scope = globalThis as unknown as {
      asked: string[];
      registration: ServiceWorkerRegistration;
    };
    scope.asked = [];
    scope.registration.showNotification = async (title, options) => {
      scope.asked.push(`${title}: ${options?.body}`);
    };
  });
  const cdp = await context.newCDPSession(page);
  const registration = new Promise<string>((found) =>
    cdp.on("ServiceWorker.workerRegistrationUpdated", (e) => {
      if (e.registrations[0]) found(e.registrations[0].registrationId);
    }),
  );
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.deliverPushMessage", {
    origin: new URL(baseURL!).origin,
    registrationId: await registration,
    data: JSON.stringify({ title: "FireHunt daily update", body: "Saved jobs: 5" }),
  });
  const shown = () =>
    worker.evaluate(() => (globalThis as unknown as { asked: string[] }).asked);
  await expect.poll(shown).toEqual(["FireHunt daily update: Saved jobs: 5"]);
});
