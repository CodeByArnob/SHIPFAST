import { beforeEach, describe, expect, it } from "vitest";
import { humanizeToken } from "../lib/format";
import { useAppStore } from "../stores/appStore";

describe("appStore", () => {
  beforeEach(() => {
    useAppStore.setState({
      activeSection: "dashboard",
      activeProjectId: null,
      theme: "midnight",
      reducedTransparency: false,
      reducedMotion: false,
      openTabs: [],
      activeTabPath: null,
      contextFiles: [],
      streamingByThread: {},
      toasts: [],
    });
  });

  it("applies Liquid Glass theme and accessibility DOM attributes", () => {
    const store = useAppStore.getState();
    store.setTheme("daylight");
    expect(document.documentElement.getAttribute("data-theme")).toBe("daylight");

    store.setReducedTransparency(true);
    expect(document.documentElement.getAttribute("data-reduced-transparency")).toBe("true");

    store.setReducedMotion(true);
    expect(document.documentElement.getAttribute("data-reduced-motion")).toBe("true");

    store.setTheme("high-contrast");
    expect(document.documentElement.getAttribute("data-theme")).toBe("high-contrast");
  });

  it("tracks multi-tab editor dirty state and resets on project switch", () => {
    const store = useAppStore.getState();
    store.setActiveProjectId("proj-1");
    store.openEditorTab({
      relativePath: "src/main.ts",
      name: "main.ts",
      language: "typescript",
      content: "const x = 1;",
    });

    expect(useAppStore.getState().openTabs).toHaveLength(1);
    expect(useAppStore.getState().openTabs[0]?.dirty).toBe(false);

    store.updateTabContent("src/main.ts", "const x = 2;");
    expect(useAppStore.getState().openTabs[0]?.dirty).toBe(true);

    store.markTabSaved("src/main.ts", "const x = 2;");
    expect(useAppStore.getState().openTabs[0]?.dirty).toBe(false);

    store.toggleContextFile("src/main.ts");
    expect(useAppStore.getState().contextFiles).toEqual(["src/main.ts"]);

    store.setActiveProjectId("proj-2");
    expect(useAppStore.getState().openTabs).toHaveLength(0);
    expect(useAppStore.getState().contextFiles).toEqual([]);
  });

  it("buffers and clears streaming AI deltas", () => {
    const store = useAppStore.getState();
    store.appendStreamDelta("t1", "Hello ");
    store.appendStreamDelta("t1", "SHIPFAST");
    expect(useAppStore.getState().streamingByThread["t1"]).toBe("Hello SHIPFAST");
    store.clearStreamBuffer("t1");
    expect(useAppStore.getState().streamingByThread["t1"]).toBeUndefined();
  });

  it("formats internal tokens without underscores for display", () => {
    expect(humanizeToken("awaiting_approval")).toBe("Awaiting Approval");
    expect(humanizeToken("openai_compatible")).toBe("OpenAI Compatible");
    expect(humanizeToken("project_open")).toBe("Project Open");
    expect(humanizeToken("custom_snake_case")).not.toContain("_");
  });
});
