import { useQueryClient } from "@tanstack/react-query";
import { App, Button, Form, Input, Modal, Segmented } from "antd";
import { useEffect, useId, useRef, useState } from "react";
import localforage from "localforage";

import { friendlyErrorMessage } from "@/lib/friendly-error";
import { fetchAdminCultivationUser, ServerRequestError, updateAdminImageBalance, type CultivationProfile } from "@/services/server-api";
import { useUserStore } from "@/stores/use-user-store";
import { adjustmentTarget, balancePreview, type Adjustment } from "./balance-adjustment";
import { compensableAmount, supportNumber, type GenerationDiagnosis } from "../../../../../../shared/image-diagnostics";
import { shortUserId, UserIdentity } from "./user-identity";

type ImageBalanceInput = Parameters<typeof updateAdminImageBalance>[1];
type ImageBalanceValues = Omit<ImageBalanceInput, "adjustmentId">;
type BalanceUser = Pick<CultivationProfile, "userId" | "displayName" | "avatarUrl" | "paidImages" | "unlimited" | "proxyQuota">;

const unconfirmedMessage = "本次调整结果尚未确认，请重试确认，不会重复增减次数。可在本页重新打开，继续确认本次调整。";

function resultUnknown(error: unknown) {
    return !(error instanceof ServerRequestError) || error.status === 408 || error.status >= 500;
}

function balanceConflict(error: unknown) {
    return error instanceof ServerRequestError && error.status === 409 && error.code === "WALLET_BALANCE_CONFLICT";
}

type IntentStorage = {
    read: (key: string) => Promise<ImageBalanceInput | null>;
    write: (key: string, value: ImageBalanceInput) => Promise<unknown>;
    remove: (key: string) => Promise<void>;
};

// The server uses the adjustment ID for idempotency. Retain that exact intent
// before sending, across closing the dialog, a reload or a dropped response.
export function createImageBalanceIntentStore(storage?: IntentStorage) {
    const intents = new Map<string, Readonly<ImageBalanceInput>>();
    const key = (adminId: string, userId: string) => JSON.stringify([adminId, userId]);
    const lock = <T,>(scope: string, task: () => Promise<T>) =>
        storage && typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request("admin-balance:" + scope, task) : task();
    const restore = async (adminId: string, userId: string) => {
        const scope = key(adminId, userId);
        const intent = intents.get(scope) ?? await storage?.read(scope);
        if (intent) intents.set(scope, Object.freeze(intent));
        return intent ?? undefined;
    };
    return {
        restore,
        get: (adminId: string, userId: string) => intents.get(key(adminId, userId)),
        async submit(adminId: string, userId: string, values: ImageBalanceValues, send = updateAdminImageBalance) {
            if (!adminId) throw new Error("请重新登录后调整次数");
            const scope = key(adminId, userId);
            const retained = intents.get(scope);
            const input = retained ?? Object.freeze({ ...values, reason: values.reason?.trim() || undefined, adjustmentId: crypto.randomUUID() });
            if (!retained) await lock(scope, async () => {
                if (await restore(adminId, userId)) throw new Error("请先确认上一笔调整");
                await storage?.write(scope, input);
                intents.set(scope, input);
            });
            const clear = () => lock(scope, async () => {
                if (intents.get(scope)?.adjustmentId === input.adjustmentId) intents.delete(scope);
                if ((await storage?.read(scope))?.adjustmentId === input.adjustmentId) await storage?.remove(scope);
            }).catch(() => { /* A later confirmation with the same ID remains safe. */ });
            try {
                const result = await send(userId, input);
                await clear();
                return result;
            } catch (error) {
                // A preflight rejection cannot establish whether an earlier attempt committed.
                if ((!retained && !resultUnknown(error)) || balanceConflict(error)) await clear();
                throw error;
            }
        },
    };
}

const pendingAdjustments = localforage.createInstance({ name: "infinite-canvas", storeName: "pending_balance_adjustments", driver: localforage.INDEXEDDB });
const imageBalanceIntents = createImageBalanceIntentStore({
    read: (key) => pendingAdjustments.getItem<ImageBalanceInput>(key),
    write: (key, value) => pendingAdjustments.setItem(key, value),
    remove: (key) => pendingAdjustments.removeItem(key),
});

export function ImageBalanceModal({ user, onClose, source, onSaved }: { user: BalanceUser; onClose: () => void; source?: GenerationDiagnosis; onSaved?: () => void }) {
    const { message } = App.useApp();
    const queryClient = useQueryClient();
    const adminId = useUserStore((state) => state.user?.id || "");
    const ownerRef = useRef(adminId);
    const [restoredIntent, setRestored] = useState(() => imageBalanceIntents.get(adminId, user.userId));
    const [mode, setMode] = useState<Adjustment>(restoredIntent ? "set" : "add");
    const [raw, setRaw] = useState("");
    const amount = /^\d+$/.test(raw) ? Number(raw) : null;
    const [expectedBalance, setExpectedBalance] = useState(restoredIntent?.expectedImageBalance ?? user.paidImages ?? 0);
    const [reason, setReason] = useState(restoredIntent?.reason ?? "");
    const [pending, setPending] = useState<"save" | "reload" | "restore" | null>("restore");
    const unknown = Boolean(restoredIntent);
    const [conflict, setConflict] = useState(false);
    const [error, setError] = useState(restoredIntent ? unconfirmedMessage : "");
    const errorRef = useRef<HTMLDivElement>(null);
    const savingRef = useRef(false);
    const inputId = useId();
    const imageBalance = adjustmentTarget(mode, expectedBalance, amount);
    const sourceId = restoredIntent ? restoredIntent.sourceJobId : source?.jobId;
    const max = source ? compensableAmount(source) : 0;
    const exceeds = Boolean(!unknown && source && imageBalance !== null && imageBalance - expectedBalance > max);
    const needsReason = Boolean(sourceId && !reason.trim());
    const valid = imageBalance !== null && !exceeds;
    const invalid = Boolean(raw) && !valid;
    const sameAdmin = Boolean(adminId && adminId === ownerRef.current);
    const isCurrentAdmin = () => sameAdmin && useUserStore.getState().user?.id === adminId;

    const showIntent = (input: ImageBalanceInput) => {
        setRestored(input);
        setExpectedBalance(input.expectedImageBalance);
        setMode("set");
        setRaw(String(input.imageBalance));
        setReason(input.reason ?? "");
        setError(unconfirmedMessage);
    };
    useEffect(() => {
        let active = true;
        void imageBalanceIntents.restore(adminId, user.userId).then((intent) => {
            if (!active) return;
            if (intent) showIntent(intent);
            setPending(null);
        }).catch(() => {
            if (active) setError("暂时无法核对本机未确认的调整。请检查浏览器存储并重新打开，尚未发放灵卷。");
        });
        return () => { active = false; };
    }, [adminId, user.userId]);
    useEffect(() => {
        if (!sameAdmin) onClose();
    }, [sameAdmin, onClose]);
    useEffect(() => {
        if (error) {
            errorRef.current?.focus({ preventScroll: true });
            errorRef.current?.scrollIntoView({ block: "nearest" });
        }
    }, [error]);

    const save = async () => {
        if (!isCurrentAdmin() || savingRef.current || pending || conflict || needsReason || (!unknown && (!valid || imageBalance === expectedBalance))) return;
        savingRef.current = true;
        setPending("save");
        setError("");
        try {
            await imageBalanceIntents.submit(adminId, user.userId, { imageBalance: imageBalance!, expectedImageBalance: expectedBalance, reason, ...(sourceId ? { sourceJobId: sourceId } : {}) });
            if (!isCurrentAdmin()) return;
            void queryClient.invalidateQueries({ queryKey: ["admin", "cultivation"] });
            void queryClient.invalidateQueries({ queryKey: ["cultivation", "profile"] });
            void queryClient.invalidateQueries({ queryKey: ["wallet"] });
            message.success(user.displayName + " 的灵卷调整已确认");
            onSaved?.();
            onClose();
        } catch (failure) {
            if (!isCurrentAdmin()) return;
            const intent = imageBalanceIntents.get(adminId, user.userId);
            if (intent) return showIntent(intent);
            setRestored(undefined);
            if (balanceConflict(failure)) {
                if (unknown) { setRaw(""); setMode("add"); setReason(""); }
                setConflict(true);
                setError("可用次数已变化，本次调整未应用。请先读取最新次数，再确认调整后的次数。");
            } else setError(failure instanceof ServerRequestError ? friendlyErrorMessage(failure, failure.status) : "未能保留确认记录，本次未发送。请检查本机存储后重试。");
        } finally {
            savingRef.current = false;
            setPending(null);
        }
    };

    const reload = async () => {
        if (!isCurrentAdmin() || savingRef.current || unknown) return;
        savingRef.current = true;
        setPending("reload");
        try {
            const latest = await fetchAdminCultivationUser(user.userId);
            if (!isCurrentAdmin()) return;
            setExpectedBalance(latest.paidImages ?? 0);
            setConflict(false);
            setError("");
        } catch {
            if (isCurrentAdmin()) setError("最新次数读取失败，请重试。");
        } finally {
            savingRef.current = false;
            setPending(null);
        }
    };

    const locked = Boolean(pending) || unknown;
    const okText = unknown ? "重试确认" : !valid ? "确认调整" : imageBalance === expectedBalance ? "余额未变化" : `确认调整为 ${imageBalance.toLocaleString()} 灵卷`;
    const operation = { add: "增加", remove: "扣减", set: "设为" }[mode];
    const validationError = exceeds ? "本次补发不能超过实扣的 " + max + " 张" : mode === "remove" && amount !== null && amount > expectedBalance ? "扣减数量超过当前余额" : "请输入有效的非负整数，调整结果不能超出安全范围";
    return (
        <Modal title={<>
            {source ? "核对并补发灵卷" : "分配灵卷"}
            <span className="admin-balance-uid" title={user.userId}>UID {shortUserId(user.userId)}</span>
        </>} width={488} rootClassName="cultivation-admin-overlay cultivation-admin-balance-modal"
            open onCancel={() => !savingRef.current && onClose()} onOk={() => void save()} okText={okText}
            cancelText={unknown ? "稍后确认" : "取消"} confirmLoading={pending === "save"}
            okButtonProps={{ disabled: Boolean(pending) || !sameAdmin || conflict || needsReason || (!unknown && (!valid || imageBalance === expectedBalance)) }}
            cancelButtonProps={{ disabled: pending === "save" }} closable={pending !== "save"} keyboard={pending !== "save"} mask={{ closable: pending !== "save" }}>
            <div className="cultivation-balance-owner"><UserIdentity user={user} /></div>
            {user.userId.length > 8 && <p className="mb-2 select-text break-all text-xs text-muted-foreground">完整 UID　{user.userId}</p>}
            <div className="cultivation-balance-current"><span>{unknown ? "本次调整前" : conflict ? "上次读取" : "当前可用"}</span><strong>{expectedBalance.toLocaleString()} 灵卷</strong></div>
            <p className="mb-4 text-xs leading-5 text-muted-foreground">
                {user.unlimited ? "生图不限次，调整余额不会改变权限。" : "只调整可用灵卷，不含已占用的部分。"}
                {user.proxyQuota ? `其他服务${user.proxyQuota.unlimited ? "不限次" : "今日剩余 " + user.proxyQuota.remainingToday + " 次"}，不受此次调整影响。` : ""}
            </p>
            {sourceId && <p className="mb-3 text-sm">关联补发 · {supportNumber(sourceId)}{!unknown && source ? ` · 已自动退还 ${source.refunded}，最多补发 ${max} 张，仅限一次。` : ""}</p>}
            {unknown && source && <p className="mb-3">请先确认上次未完成的调整，本次不会发起新补发。</p>}
            <Form className="cultivation-balance-form" layout="vertical" onFinish={() => void save()}>
                {!sourceId && <Segmented block className="mb-4" aria-label="调整方式" disabled={locked} value={mode} options={[
                    { value: "add", label: "增加" }, { value: "remove", label: "扣减" }, { value: "set", label: "设为" },
                ]} onChange={(value) => { setMode(value as Adjustment); setRaw(""); }} />}
                <Form.Item label={mode === "set" ? "调整后的余额" : operation + "数量"} htmlFor={inputId} validateStatus={invalid ? "error" : undefined} help={invalid ? <span id={`${inputId}-error`}>{validationError}</span> : undefined}>
                    <Input id={inputId} autoFocus type="number" min={0} step={1} inputMode="numeric" size="large" suffix="灵卷" value={raw}
                        placeholder={mode === "set" ? "填写最终余额" : "填写本次" + operation + "的数量"}
                        onChange={(event) => setRaw(event.target.value)} disabled={locked} aria-describedby={invalid ? `${inputId}-error` : undefined} />
                </Form.Item>
                {!unknown && <div className="admin-presets">
                    {(source ? [...new Set([1, max])] : mode === "set" ? [0, 10, 30, 50, 100] : [1, 5, 10, 30, 50, 100]).map((n) =>
                        <Button key={n} disabled={locked || (mode === "remove" && n > expectedBalance) || Boolean(source && n > max)}
                            aria-pressed={amount === n} onClick={() => setRaw(String(n))}>{mode === "add" ? "+" : mode === "remove" ? "−" : ""}{n}</Button>)}
                </div>}
                <p className="cultivation-balance-preview" aria-live="polite">{valid ? balancePreview(expectedBalance, imageBalance) + " 灵卷" : "待填写有效数量"}</p>
                <div className="mb-4">
                    <label className="text-sm" htmlFor={`${inputId}-reason`}>调整说明（{sourceId ? "必填" : "选填"}，将写入管理记录）</label>
                    <Input.TextArea id={`${inputId}-reason`} className="mt-2" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} rows={2} disabled={locked} aria-label="调整说明" placeholder="补充本次调整的背景" />
                </div>
                {error ? <div ref={errorRef} tabIndex={-1} role="alert" className="cultivation-balance-error"><p>{error}</p>{conflict ? <Button className="mt-2" onClick={() => void reload()} loading={pending === "reload"} disabled={Boolean(pending)}>读取最新次数</Button> : null}</div> : null}
            </Form>
        </Modal>
    );
}
