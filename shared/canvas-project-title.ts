export const MAX_CANVAS_PROJECT_TITLE_LENGTH = 160;

export function canvasProjectTitleError(title: string) {
    if (title.length > MAX_CANVAS_PROJECT_TITLE_LENGTH) return `画布名称最多 ${MAX_CANVAS_PROJECT_TITLE_LENGTH} 个字`;
    if (/\p{C}/u.test(title)) return "画布名称包含无法保存的字符，请修改名称";
    return undefined;
}
