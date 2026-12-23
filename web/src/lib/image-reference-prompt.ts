import type { ReferenceImage } from "@/types/image";

export function imageReferenceLabel(index: number) {
    return `图片${index + 1}`;
}

export function buildImageReferencePromptText(prompt: string, references: ReferenceImage[]) {
    const text = prompt.trim();
    if (!references.length) return text;
    const labels = references.map((_, index) => imageReferenceLabel(index));
    return `参考图片编号：${labels.join("、")}。请按这些编号理解提示词中的图片引用。\n\n${text}`;
}

const chineseDigits = "零一二三四五六七八九";

function referenceNumber(text: string) {
    if (/^\d+$/.test(text)) return Number(text);
    if (!text.includes("十")) return chineseDigits.indexOf(text);
    const [tens, ones] = text.split("十");
    return (tens ? chineseDigits.indexOf(tens) : 1) * 10 + (ones ? chineseDigits.indexOf(ones) : 0);
}

export function missingImageReferenceNumbers(prompt: string, count: number) {
    const missing = new Set<number>();
    const text = prompt.normalize("NFKC");
    const mentions = /(?:图片|(?<![构地绘截草插贴])图|\bimage|第)\s*#?\s*(\d+|[一二三四五六七八九]?十[一二三四五六七八九]?|[零一二三四五六七八九])/gi;
    for (const match of text.matchAll(mentions)) {
        const suffix = text.slice(match.index + match[0].length);
        if (match[0].startsWith("第")) {
            if (!/^\s*张图/.test(suffix)) continue;
        } else if (/^\s*(?:[.:x×]\s*\d|[kdp]\b|px|张|幅|帧|像素|厘米|毫米|米|%)/i.test(suffix)) {
            continue; // Sizes, ratios and quantities such as 图片16:9 and 图片3张.
        }
        if (match[1] === "一" && /^(?:致|样|般|个|分为|起|共|定)/.test(suffix)) continue;
        if (match[1] === "三" && suffix.startsWith("分法")) continue;
        const number = referenceNumber(match[1]);
        if (Number.isSafeInteger(number) && (number < 1 || number > count)) missing.add(number);
    }
    return [...missing];
}
