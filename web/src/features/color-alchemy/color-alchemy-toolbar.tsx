import { Dropdown, Tooltip } from "antd";
import { ArrowLeft, BookmarkPlus, ClipboardCopy, ClipboardPaste, Download, Ellipsis, FileImage, FolderOpen, ImagePlus, Redo2, RotateCcw, Save, Trash2, Undo2 } from "lucide-react";

type ColorAlchemyToolbarProps = {
    title: string;
    size?: string;
    count: number;
    canReturn: boolean;
    returning: boolean;
    canUndo: boolean;
    canRedo: boolean;
    originalPinned: boolean;
    saving: boolean;
    uploading: boolean;
    onReturn: () => void;
    onUndo: () => void;
    onRedo: () => void;
    onToggleOriginal: () => void;
    onReset: () => void;
    onCopy: () => void;
    onPaste: () => void;
    onSave: () => void;
    onExport: () => void;
    onOpenSources: () => void;
    onAdd: () => void;
    onRecipe: () => void;
    onRemove: () => void;
};

export function ColorAlchemyToolbar(props: ColorAlchemyToolbarProps) {
    const { title, count, size, canReturn, returning, canUndo, canRedo, originalPinned, saving, uploading, onReturn, onUndo, onRedo, onToggleOriginal, onReset, onCopy, onPaste, onSave, onExport, onOpenSources, onAdd, onRecipe, onRemove } = props;
    return (
        <header className="color-alchemy-toolbar">
            <div className="lc-tool-group lc-project">
                {canReturn && (
                    <button type="button" className="lc-action lc-back" aria-label="返回画布" title="添加为新节点，原图会保留" onClick={onReturn} disabled={returning}>
                        <ArrowLeft size={16} />
                        <span>{returning ? "正在返回" : "返回画布"}</span>
                    </button>
                )}
                <button type="button" className="lc-action lc-sources" onClick={onOpenSources}>
                    <FolderOpen size={16} />
                    素材 <span>{count}</span>
                </button>
                <button type="button" className="lc-action lc-import" aria-label="添加图片" disabled={uploading} onClick={onAdd}>
                    <ImagePlus size={17} />
                    <span>{uploading ? "正在载入" : "添加图片"}</span>
                </button>
                <span className="lc-separator" />
                <div className="lc-document">
                    <h1 title={title}>{title}</h1>
                    {size && <span>{size}</span>}
                </div>
            </div>
            <div className="lc-tool-group">
                <Tooltip title="撤销  Ctrl / ⌘ Z">
                    <button type="button" className="color-toolbar-icon" aria-label="撤销" disabled={!canUndo} onClick={onUndo}>
                        <Undo2 size={17} />
                    </button>
                </Tooltip>
                <Tooltip title="重做  Ctrl / ⌘ Shift Z">
                    <button type="button" className="color-toolbar-icon" aria-label="重做" disabled={!canRedo} onClick={onRedo}>
                        <Redo2 size={17} />
                    </button>
                </Tooltip>
                <button type="button" className="lc-action lc-plain lc-reset" onClick={onReset} title="重置全部调整，可撤销">
                    <RotateCcw size={15} />
                    重置
                </button>
                <Dropdown
                    trigger={["click"]}
                    menu={{
                        items: [
                            { key: "original", icon: <FileImage size={15} />, label: originalPinned ? "退出原图视图" : "固定查看原图", onClick: onToggleOriginal },
                            { key: "reset", icon: <RotateCcw size={15} />, label: "重置全部调整（可撤销）", onClick: onReset },
                            { type: "divider" },
                            { key: "recipe", icon: <BookmarkPlus size={15} />, label: "保存与管理配方", onClick: onRecipe },
                            { key: "copy", icon: <ClipboardCopy size={15} />, label: "复制调色参数", onClick: onCopy },
                            { key: "paste", icon: <ClipboardPaste size={15} />, label: "粘贴调色参数", onClick: onPaste },
                            { type: "divider" },
                            { key: "remove", icon: <Trash2 size={15} />, danger: true, label: "删除当前草稿", onClick: onRemove },
                        ],
                    }}
                >
                    <button type="button" className="color-toolbar-icon" aria-label="更多操作">
                        <Ellipsis size={19} />
                    </button>
                </Dropdown>
                <div className="lc-tool-group lc-desktop-actions">
                    <span className="lc-separator" />
                    <button type="button" className="lc-action" disabled={saving} onClick={onSave}>
                        <Save size={16} />
                        {saving ? "保存中" : "保存到藏卷阁"}
                    </button>
                    <button type="button" className="lc-action lc-primary" onClick={onExport}>
                        <Download size={16} />
                        导出文件
                    </button>
                </div>
            </div>
        </header>
    );
}
