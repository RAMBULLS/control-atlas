import { expect, test, type Page } from "@playwright/test";
import type { JourneyCard } from "../../src/ui/components/atlas-territory/JourneyPanels";
import type { RecordCard } from "../../src/ui/components/atlas-territory/RecordPanels";
import type { ConnectionList } from "../../src/ui/components/atlas-territory/ConnectionList";
import type { AtlasTerritoryPage } from "../../src/ui/pages/AtlasTerritoryPage";
import type { CommonsPage } from "../../src/ui/pages/CommonsPage";
import { dismissOnboarding, gotoApp, waitForAppReady } from "./support.mjs";

type Journey = Parameters<typeof JourneyCard>[0]["journey"];
type Atlas = Parameters<typeof AtlasTerritoryPage>[0]["state"];
type Directory = Extract<Parameters<typeof CommonsPage>[0]["viewState"], { view: "commons" }>;

async function arrive(page: Page, route: string) {
  await gotoApp(page, route);
  await waitForAppReady(page);
  await dismissOnboarding(page);
}

test("Record and full list distinguish cited map links from all published relationships", async ({ page }) => {
  const control: Pick<Parameters<typeof RecordCard>[0], "label"> & Pick<Parameters<typeof ConnectionList>[0], "nodeId"> =
    { label: "AC-2", nodeId: "nist-800-53:AC-2" };
  await arrive(page, "/#/atlas/" + control.nodeId);
  const count = page.locator(".atl-card dd").filter({ hasText: /cited publisher link/ });
  await expect(count).toBeVisible({ timeout: 90000 });
  const mapCount = (await count.innerText()).split(" ")[0];
  await page.getByRole("link", { name: "Full connection list" }).click();
  const list = page.getByRole("region", { name: "All connections · " + control.label });
  await expect(list).toContainText("The map counts " + mapCount + " cited publisher");
  const filter = list.getByRole("combobox", { name: "Relationship" });
  const total = (await filter.locator("option").first().innerText()).split(" · ")[1];
  await expect(list).toContainText(total + " published relationships in total");
  await filter.selectOption("assesses");
  await expect(list.getByRole("row").nth(1)).toContainText("Assesses");
  await expect(list).toContainText(total + " published relationships in total");
  await list.getByRole("button", { name: "Back to the map" }).click();
  await expect(count).toContainText(mapCount + " cited publisher");
});

test("Journey and pinned publication links both clear incompatible framework IDs", async ({ page }) => {
  const journey: Pick<Journey, "id" | "label"> = { id: "controls", label: "Controls & baselines" };
  const pins: Pick<Atlas, "atlasPins"> = { atlasPins: JSON.stringify(["nist-800-53b", "nist-800-53"]) };
  await arrive(page, "/#/atlas?atlasJourney=" + journey.id);
  const chooser = page.getByRole("link", { name: "Compare SP 800-53B baselines" });
  await expect(page.getByRole("group", { name: journey.label, exact: true })).toBeVisible();
  await expect(chooser).toHaveAttribute("href", /intent=baselines/);
  const destination = await chooser.getAttribute("href");
  await arrive(page, "/#/atlas?atlasPins=" + encodeURIComponent(pins.atlasPins!));
  await expect(chooser).toHaveAttribute("href", destination!);
  await chooser.press("Enter");
  await expect(page.getByRole("combobox", { name: "Baseline A" })).toHaveValue("");
  await expect(page.getByRole("combobox", { name: "Baseline B" })).toHaveValue("");
});

test("A resource comparison remains reachable after filtering to no results", async ({ page }) => {
  const scope: Pick<Directory, "collection" | "showAll"> = { collection: "dod-cybersecurity-portals", showAll: "true" };
  await arrive(page, "/#/resources?" + new URLSearchParams(scope));
  await page.locator(".workspace-advanced-controls > summary").click();
  await page.getByRole("button", { name: "Compare resources" }).click();
  await page.getByRole("checkbox", { name: /Select Official DISA STIG Viewer/ }).check();
  await page.getByRole("checkbox", { name: /Select DISA SCAP Compliance Checker/ }).check();
  const search = page.getByRole("searchbox", { name: "Find resources" });
  await search.fill("zzqx987unmatched");
  await search.press("Enter");
  await expect(page.getByText("No resources match.")).toBeVisible();
  await page.getByRole("button", { name: "View comparison" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Selected resources" })).toBeFocused();
  await expect(page.getByRole("row", { name: /Purpose/ })).toContainText("SCAP");
});
