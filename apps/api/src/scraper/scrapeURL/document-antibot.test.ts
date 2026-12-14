import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  Engine as RegisteredEngine,
  EngineName,
} from "../../service/engines";
import { createService, replaceService } from "../../service/service";
import { scrapeOptions } from "../../controllers/v2/types";
import { CostTracking } from "../../lib/cost-tracking";

vi.mock("../WebScraper/utils/blocklist", () => ({
  isUrlBlocked: vi.fn(() => false),
}));

import { scrapeURL } from ".";
import { coreEngineFeatures } from "./engines";
import type { EngineScrapeResult } from "./engines";
import { AddFeatureError, DocumentAntibotError } from "./error";

// A document anti-bot block is only recoverable by re-fetching the file
// through an engine that prefetches files via a browser handoff. Without one,
// retrying just re-downloads the same response and re-flags it as a document,
// ping-ponging until the retry limit, so the scrape must fail on the first
// block instead.

function engine(
  name: EngineName,
  scrape: RegisteredEngine["scrape"],
  extra: Partial<Pick<RegisteredEngine, "features" | "prefetchesFiles">> = {},
): RegisteredEngine {
  return {
    name,
    quality: 10,
    features: extra.features ?? {},
    enabled: () => true,
    maxReasonableTime: () => 5000,
    scrape,
    prefetchesFiles: extra.prefetchesFiles === true,
  };
}

function install(engines: ReadonlyArray<RegisteredEngine>) {
  replaceService(
    createService(
      { modules: {}, extensions: [] },
      {
        core: { name: "core", engines, engineFeatures: coreEngineFeatures },
        logger: { error: vi.fn() },
      },
    ),
  );
}

// fetch flags the response as a document; the document engine finds it
// blocked by anti-bot.
function blockedDocumentEngines(extra: Array<RegisteredEngine> = []) {
  const fetchScrape = vi.fn(async (): Promise<EngineScrapeResult> => {
    throw new AddFeatureError(["document"]);
  });
  const documentScrape = vi.fn(async (): Promise<EngineScrapeResult> => {
    throw new DocumentAntibotError();
  });
  install([
    engine("fetch", fetchScrape),
    engine("document", documentScrape, { features: { document: true } }),
    ...extra,
  ]);
  return { documentScrape };
}

async function scrape() {
  return scrapeURL(
    "document-antibot",
    "https://example.com/file.docx",
    scrapeOptions.parse({ formats: ["markdown"] }),
    { teamId: "team-document-antibot", orgId: null },
    new CostTracking(),
  );
}

afterEach(() => {
  replaceService(undefined);
});

describe("document anti-bot handling", () => {
  it("fails on the first block when no engine can prefetch files", async () => {
    const { documentScrape } = blockedDocumentEngines();

    const result = await scrape();

    expect(result.success).toBe(false);
    if (result.success) {
      return;
    }
    expect(result.error).toBeInstanceOf(DocumentAntibotError);
    expect(documentScrape).toHaveBeenCalledTimes(1);
  });

  it("keeps retrying instead of failing fast when a file-prefetch engine is enabled", async () => {
    const prefetchScrape = vi.fn(async (): Promise<EngineScrapeResult> => {
      throw new AddFeatureError(["document"]);
    });
    const { documentScrape } = blockedDocumentEngines([
      engine("playwright", prefetchScrape, { prefetchesFiles: true }),
    ]);

    await scrape();

    expect(documentScrape.mock.calls.length).toBeGreaterThan(1);
  });
});
