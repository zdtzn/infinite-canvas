import { useEffect, useRef, useState } from "react";
import type { InputProps, InputRef } from "antd";
import { App, Button, Input, Pagination } from "antd";
import { Search } from "lucide-react";
import { useBeforeUnload, useBlocker, useSearchParams } from "react-router-dom";

export function useAdminParams() {
    const [params, setParams] = useSearchParams();
    const update = (changes: Record<string, string | null>, push = false) => {
        const next = new URLSearchParams(params);
        for (const [key, value] of Object.entries(changes)) {
            if (value) next.set(key, value);
            else next.delete(key);
        }
        if (next.toString() !== params.toString()) setParams(next, { replace: !push });
    };
    return { params, update };
}

// Ant InputNumber keeps the previous number while a replacement such as
// "-" is incomplete. Expose that state as null so a save can never use it.
export function IntegerField({ value, onChange, signed, ...props }: Omit<InputProps, "value" | "onChange"> & {
    value?: number | null; onChange: (value: number | null) => void; signed?: boolean;
}) {
    const [draft, setDraft] = useState<string>();
    const parse = (text: string) => {
        const number = Number(text);
        return (signed ? /^[+-]?\d+$/ : /^\d+$/).test(text) && Number.isSafeInteger(number) ? number : null;
    };
    const display = draft !== undefined && parse(draft) === (value ?? null) ? draft : String(value ?? "");
    return <Input inputMode={signed ? "text" : "numeric"} autoComplete="off" {...props}
        value={props.disabled ? "" : display}
        onChange={(e) => {
            setDraft(e.target.value);
            onChange(parse(e.target.value));
        }} />;
}

export function AdminSearch({ value, onChange, placeholder, focus, busy, scope }: {
    value: string; onChange: (term: string) => void; placeholder: string; focus?: number; scope?: string; busy?: (pending: boolean) => void;
}) {
    const [text, setText] = useState(value);
    const [composing, setComposing] = useState(false);
    const ref = useRef<InputRef>(null);
    useEffect(() => { if (focus) ref.current?.focus({ cursor: "all" }); }, [focus]);
    useEffect(() => { setText(value); }, [value]);
    useEffect(() => {
        const pending = text.trim() !== value;
        busy?.(pending);
        if (!pending || composing) return;
        const timer = window.setTimeout(() => onChange(text.trim()), 250);
        return () => window.clearTimeout(timer);
    }, [busy, composing, onChange, text, value]);
    return <Input ref={ref} allowClear maxLength={128} prefix={scope && text === value ? <span className="mr-1 text-xs text-primary">{scope}</span> : <Search className="mr-1 size-4 text-muted-foreground" />}
        placeholder={placeholder} aria-label={placeholder} value={text} onChange={(event) => setText(event.target.value)}
        onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
        onPressEnter={() => { if (!composing) onChange(text.trim()); }} />;
}

export function PageBar({ total, page, onPage, pageSize = 20 }: { total: number; page: number; pageSize?: number; onPage: (page: number) => void }) {
    if (page === 1 && total <= pageSize) return null;
    return <div className="admin-pages">
        <span>共 {total.toLocaleString()} 条</span>
        <Pagination responsive showLessItems current={page} total={total} pageSize={pageSize} showSizeChanger={false} onChange={onPage} />
    </div>;
}

export function LoadError({ retry, text = "读取失败，请重试" }: { retry: () => void; text?: string }) {
    return <div role="alert" className="flex flex-wrap items-center justify-center gap-3 py-8 text-sm">
        <span>{text}</span><Button onClick={retry}>重新读取</Button>
    </div>;
}

export function useEditorGuard(dirty: boolean, busy: boolean) {
    const { modal, message } = App.useApp();
    const blocker = useBlocker(dirty || busy);
    const confirm = (onOk: () => void, onCancel?: () => void) => modal.confirm({
        rootClassName: "cultivation-admin-overlay",
        title: "放弃未保存的更改？",
        icon: null,
        content: "关闭后，本次修改不会被保存。",
        okText: "放弃更改",
        cancelText: "继续编辑",
        onOk, onCancel,
    });
    useBeforeUnload((event) => {
        if (dirty || busy) {
            event.preventDefault();
            event.returnValue = "";
        }
    });
    useEffect(() => {
        if (blocker.state !== "blocked") return;
        if (busy) {
            message.info("正在保存，请稍候再离开");
            blocker.reset();
            return;
        }
        const dialog = confirm(blocker.proceed, blocker.reset);
        return () => dialog.destroy();
    }, [blocker, busy, modal, message]);
    return (leave: () => void) => {
        if (busy) return;
        if (dirty) confirm(leave);
        else leave();
    };
}
