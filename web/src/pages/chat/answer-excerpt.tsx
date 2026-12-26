import { Button, Modal } from "antd";
import { Brush } from "lucide-react";
import { useCallback, useRef, useState, type RefObject } from "react";
import { useNavigate } from "react-router-dom";
import { PUBLIC_MODE } from "@/constant/runtime-config";
import { issueTransfer } from "@/services/work-transfer";
import { useUserStore } from "@/stores/use-user-store";

function rangeWithin(element: HTMLElement | null) {
    const selected = window.getSelection();
    if (!element || !selected?.rangeCount || selected.isCollapsed) return "";
    const range = selected.getRangeAt(0);
    if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) return "";
    return selected.toString().trim();
}

export function AnswerExcerpt({ content, answer }: { content: string; answer: RefObject<HTMLDivElement | null> }) {
    const [initial, setInitial] = useState<string>();
    const pressed = useRef("");
    return (
        <>
            <Button size="small" type="text" className="!min-h-8 !text-xs" icon={<Brush className="size-3.5" />}
                onPointerDown={() => { pressed.current = rangeWithin(answer.current); }}
                onClick={event => {
                    setInitial((event.detail ? pressed.current : "") || rangeWithin(answer.current));
                    pressed.current = "";
                }}>选段起稿</Button>
            {initial !== undefined && <ExcerptDialog content={content} initial={initial} close={() => setInitial(undefined)} />}
        </>
    );
}

function ExcerptDialog({ content, initial, close }: { content: string; initial: string; close: () => void }) {
    const navigate = useNavigate();
    const owner = useUserStore(state => PUBLIC_MODE ? state.user?.id || "" : "local");
    const [excerpt, setExcerpt] = useState(initial);
    const initialOwner = useRef(owner);
    const field = useCallback((input: HTMLTextAreaElement | null) => {
        if (!input) return;
        // Native select also fires when a touch selection handle moves in a read-only textarea.
        const read = () => {
            if (document.activeElement === input) setExcerpt(content.slice(input.selectionStart, input.selectionEnd).trim());
        };
        input.addEventListener("select", read);
        document.addEventListener("selectionchange", read);
        return () => {
            input.removeEventListener("select", read);
            document.removeEventListener("selectionchange", read);
        };
    }, [content]);
    const go = () => {
        if (!owner || initialOwner.current !== owner || !excerpt || (PUBLIC_MODE && useUserStore.getState().user?.id !== owner)) return;
        navigate("/image", { state: issueTransfer(owner, { kind: "excerpt", prompt: excerpt }) });
    };
    return (
        <Modal open title="选段起稿" width={530} centered okText="带到丹青台" cancelText="取消" onCancel={close}
            onOk={go} okButtonProps={{ disabled: !excerpt || !owner }}>
            <div className="max-h-[62svh] space-y-3 overflow-auto">
                <p>在下方选中要使用的文字。只带走选段，保留丹青台的参考图，不会自动生成。</p>
                <textarea aria-label="选择回答片段" className="h-40 w-full resize-y rounded-lg border bg-transparent p-3 text-base leading-7"
                    ref={field} readOnly value={content} />
                <div className="flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">已选 {excerpt.length} 字</span>
                    <Button size="small" type="link" onClick={() => setExcerpt(content.trim())}>选用整条回答</Button>
                </div>
                {excerpt && <p className="max-h-32 overflow-y-auto rounded-md bg-muted p-2.5 break-words whitespace-pre-wrap">{excerpt}</p>}
            </div>
        </Modal>
    );
}
