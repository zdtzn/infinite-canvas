import { expect, test } from "bun:test";
import { applyPlatformChannels, assertModelAvailable, defaultConfig, modelPreflight } from "./use-config-store";

test("the selected channel must advertise the requested capability", () => {
    const config = applyPlatformChannels(defaultConfig, [{ ...defaultConfig.channels[0], id: "paint", models: [{ name: "paint", capability: "image" }] }]);
    expect(modelPreflight(config, config.imageModel, "image")).toBeNull();
    for (const unsupported of ["text", "audio", "video"] as const) {
        expect(() => assertModelAvailable(config, config.imageModel, unsupported)).toThrow("未配置");
    }
    expect(modelPreflight(config, config.imageModel, "video")).toContain("未配置视频模型");
    expect(modelPreflight(config, "", "video")).toContain("未配置视频模型");
    expect(modelPreflight(config, "old::paint", "image")).toContain("重新选择");
    expect(modelPreflight({ ...config, channels: config.channels.map((item) => ({ ...item, baseUrl: "" })) }, config.imageModel, "image")).toContain("渠道");
});
