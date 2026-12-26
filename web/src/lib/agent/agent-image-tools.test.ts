import { afterEach, beforeEach, expect, mock, test } from "bun:test";

import { cleanRecipeConfig } from "@/lib/image-recipe";
import { defaultConfig, useConfigStore } from "@/stores/use-config-store";
import { resetWorkbenchAgentSession, useWorkbenchAgentStore } from "@/stores/use-workbench-agent-store";
import { runSiteTool } from "./agent-site-tools";

let config: ReturnType<typeof useConfigStore.getState>;
let workbench: ReturnType<typeof useWorkbenchAgentStore.getState>;
const settings = cleanRecipeConfig({ ...defaultConfig, count: "1", size: "3:2" });

beforeEach(() => {
    config = useConfigStore.getState();
    workbench = useWorkbenchAgentStore.getState();
    useConfigStore.setState({ config: { ...defaultConfig, count: "4" } });
    resetWorkbenchAgentSession();
    useWorkbenchAgentStore.setState({ activeImageSettings: { owner: "local", settings } });
});

afterEach(() => {
    useConfigStore.setState(config);
    useWorkbenchAgentStore.setState(workbench);
});

test("site tools use the active draft unless the user explicitly requested a new count", async () => {
    const navigate = mock(() => {});
    expect(await runSiteTool("workbench_image_get_config", {}, navigate)).toMatchObject({ current: { count: "1" } });
    expect(useConfigStore.getState().config.count).toBe("4");
    expect(await runSiteTool("workbench_image_generate", { prompt: "山海", run: false }, navigate)).toMatchObject({ applied: { count: "1" } });
    expect(await runSiteTool("workbench_image_generate", { count: 2, run: false }, navigate)).toMatchObject({ applied: { count: "2" } });
    expect(navigate).toHaveBeenCalledWith("/image");
    expect(useWorkbenchAgentStore.getState().tasks).toHaveLength(0);
});

test("a different owner and a reset both prevent an old image recipe from affecting the next command", async () => {
    useWorkbenchAgentStore.setState({ activeImageSettings: { owner: "someone-else", settings } });
    expect(await runSiteTool("workbench_image_get_config", {}, mock(() => {}))).toMatchObject({ current: { count: "4" } });
    resetWorkbenchAgentSession();
    expect(useWorkbenchAgentStore.getState().activeImageSettings).toBeNull();
});
