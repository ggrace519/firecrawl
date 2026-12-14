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
import {
  AddFeatureError,
  DocumentAntibotError,
  DocumentFetchProxyError,
  PDFAntibotError,
  PDFFetchProxyError,
} from "./error";

// Anti-bot blocks and proxy failures on PDF and document downloads are only
// recoverable by re-fetching the file through an engine that prefetches
// files via a browser handoff. Without one, retrying just re-downloads the
// same response and re-flags it, ping-ponging until the retry limit, so the
// scrape must fail on the first occurrence instead.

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

const cases = [
  { kind: "pdf", ErrorClass: PDFAntibotError },
  { kind: "pdf", ErrorClass: PDFFetchProxyError },
  { kind: "document", ErrorClass: DocumentAntibotError },
  { kind: "document", ErrorClass: DocumentFetchProxyError },
] as const;

// fetch flags the response as a file of `kind`; the file engine then fails
// with the given error.
function failingFileEngines(
  { kind, ErrorClass }: (typeof cases)[number],
  extra: Array<RegisteredEngine> = [],
) {
  const fetchScrape = vi.fn(async (): Promise<EngineScrapeResult> => {
    throw new AddFeatureError([kind]);
  });
  const fileScrape = vi.fn(async (): Promise<EngineScrapeResult> => {
    throw new ErrorClass();
  });
  install([
    engine("fetch", fetchScrape),
    engine(kind, fileScrape, { features: { [kind]: true } }),
    ...extra,
  ]);
  return { fileScrape };
}

async function scrape() {
  return scrapeURL(
    "file-prefetch-fail-fast",
    "https://example.com/file",
    scrapeOptions.parse({ formats: ["markdown"] }),
    { teamId: "team-file-prefetch", orgId: null },
    new CostTracking(),
  );
}

afterEach(() => {
  replaceService(undefined);
});

describe.each(cases)("$ErrorClass.name", testCase => {
  it("fails on the first occurrence when no engine can prefetch files", async () => {
    const { fileScrape } = failingFileEngines(testCase);

    const result = await scrape();

    expect(result.success).toBe(false);
    if (result.success) {
      return;
    }
    expect(result.error).toBeInstanceOf(testCase.ErrorClass);
    expect(fileScrape).toHaveBeenCalledTimes(1);
  });

  it("keeps retrying instead of failing fast when a file-prefetch engine is enabled", async () => {
    const prefetchScrape = vi.fn(async (): Promise<EngineScrapeResult> => {
      throw new AddFeatureError([testCase.kind]);
    });
    const { fileScrape } = failingFileEngines(testCase, [
      engine("playwright", prefetchScrape, { prefetchesFiles: true }),
    ]);

    await scrape();

    expect(fileScrape.mock.calls.length).toBeGreaterThan(1);
  });
});
