import { expect, test } from "bun:test";
import { missingImageReferenceNumbers } from "./image-reference-prompt";

test("flags missing and zero reference numbers in prompt order without duplicating repeated mentions", () => {
    expect(missingImageReferenceNumbers("参考图片1的人物，图 ３ 的构图，图片3、参考图12、图片0", 2)).toEqual([3, 12, 0]);
    expect(missingImageReferenceNumbers("图片1里的天空", 0)).toEqual([1]);
    expect(missingImageReferenceNumbers("图1、图片2、图3", 3)).toEqual([]);
});

test("does not mistake sizes, ratios, quantities and figure styles for reference numbers", () => {
    expect(missingImageReferenceNumbers("构图三分法，图片16:9，图片1024×1024，图 4K，图片3张，图片 3D 渲染，构图2，图 3.5 米", 1)).toEqual([]);
    expect(missingImageReferenceNumbers("图2：拿花，图片 3，图 4。", 1)).toEqual([2, 3, 4]);
});

test("understands numbered reference aliases without flagging general instructions", () => {
    expect(missingImageReferenceNumbers("按图一、参考图三和第 4 张图调整，Image #5，图片十一。请生成第6张海报", 2)).toEqual([3, 4, 5, 11]);
});

test("ignores common Chinese descriptions of a single picture and instructions to keep images consistent", () => {
    expect(missingImageReferenceNumbers("图片一分为二，两张图一致，做一张和原图一样的海报，构图一般。图片一个人，图三分法", 0)).toEqual([]);
});
