import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { availability, type FeatureGroup } from "../src/app/availability";

// Pages load lazily, as in the build (Settings has a chunk per page): the first
// one a test file opens is compiled then, which takes a while when the suite
// runs in parallel, and several times that on a slow, CPU-limited machine (a
// check on a Launchway node). `findBy…` and `waitFor` wait for it this long:
// less than a test may take (vitest.shared.ts), so a page that never comes
// fails with what is missing rather than with the test's timeout.
configure({ asyncUtilTimeout: 15_000 });

// The dashboard hides what the server does not serve yet (src/app/availability.ts). The tests
// exercise every page as the server serves it; tests/availability.test.tsx turns groups off.
for (const group of Object.keys(availability) as FeatureGroup[]) availability[group] = true;

/* jsdom has no modal dialogs, media queries or event streams; these stand-ins
 * give components the browser behaviour they rely on. */
HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
  this.setAttribute("open", "");
};
HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
  if (!this.hasAttribute("open")) return;
  this.removeAttribute("open");
  this.dispatchEvent(new Event("close"));
};

/** Layout never changes in jsdom; tests that care call the callback themselves. */
class StillResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

class SilentEventSource extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  readonly url: string;
  readyState = 0;
  constructor(url: string) {
    super();
    this.url = url;
  }
  close(): void {
    this.readyState = 2;
  }
}

beforeEach(() => {
  // A Belgian browser: English interface, Belgian conventions (see resolveFormatLocale).
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["nl-BE", "en-GB"]);
  vi.stubGlobal(
    "matchMedia",
    (query: string): MediaQueryList =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        dispatchEvent: () => false,
      }) as MediaQueryList,
  );
  vi.stubGlobal("EventSource", SilentEventSource);
  vi.stubGlobal("ResizeObserver", StillResizeObserver);
});

afterEach(() => {
  cleanup();
});
