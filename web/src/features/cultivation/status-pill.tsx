import { type CSSProperties, type ReactNode, useId, useRef, useState } from "react";
import { Popover } from "antd";
import { Link } from "react-router-dom";

import { cn } from "@/lib/utils";
import type { CultivationProfile } from "@/services/server-api";
import { useUserStore } from "@/stores/use-user-store";

import { isDouEmperorRealm } from "./imperial-mode";
import { ImperialSeal } from "./imperial-seal";
import { RealmIcon } from "./realm-icon";
import { useCultivationProfile } from "./queries";
import { cultivationAccentColor, cultivationStageLabel, imageQuotaText } from "./utils";
import "./cultivation-visuals.css";

type IdentityComponent = typeof import("./imperial-identity").default;

export function CultivationStatusPill() {
    const { data, isError } = useCultivationProfile();
    const user = useUserStore((state) => state.user);
    if (!data && !user) return null;
    // The verified session can supply identity while the live profile loads;
    // balances and entitlements must still come from the profile.
    const isDouEmperor = isDouEmperorRealm(data?.realmId ?? user?.realmId);
    const label = isDouEmperor ? "斗帝 · 诸天至尊" : data ? cultivationStageLabel(data.realmName, data.stageName) : "我的修炼";
    const quota = data ? imageQuotaText(data) : "";
    const accentColor = cultivationAccentColor(data?.color ?? "#c9a86a");
    const statusClassName = cn(
        "cultivation-status-pill inline-flex size-8 shrink-0 items-center justify-center rounded-md border text-sm font-medium lg:h-8 lg:w-auto lg:min-w-0 lg:gap-2 lg:px-2.5",
        isDouEmperor ? "is-imperial-identity !text-[#78531f] hover:!text-[#533607] dark:!text-[#e4ca8b] dark:hover:!text-[#f3dfad]" : "!text-stone-700 hover:!text-stone-950 dark:!text-stone-200 dark:hover:!text-white",
    );
    const statusContent = (
        <>
            {isDouEmperor ? <ImperialSeal className="size-7" decorative /> : <RealmIcon iconKey={data?.iconKey ?? "Sparkles"} className="size-3.5 shrink-0" />}
            <span className="cultivation-status-copy hidden max-w-32 truncate lg:block">{label}</span>
            {!isDouEmperor && quota ? <span className="cultivation-status-copy hidden max-w-40 shrink-0 truncate text-xs text-stone-600 lg:block dark:text-stone-300">{quota}</span> : null}
        </>
    );

    if (!isDouEmperor)
        return (
            <Link to="/cultivation" className={statusClassName} style={{ "--cultivation-accent": accentColor } as CSSProperties} title={quota ? `${label} · ${quota}` : label} aria-label={`打开我的修炼：${label}`}>
                {statusContent}
            </Link>
        );

    return <ImperialPill key={data?.userId ?? user?.id} className={statusClassName} data={data} isError={isError}>{statusContent}</ImperialPill>;
}

function ImperialPill({ className, children, data, isError }: { className: string; children: ReactNode; data?: CultivationProfile; isError: boolean }) {
    const [open, setOpen] = useState(false);
    const [Identity, setIdentity] = useState<IdentityComponent | null>();
    const trigger = useRef<HTMLButtonElement>(null);
    const id = useId();
    const toggle = (next: boolean) => {
        setOpen(next);
        if (next && !Identity) {
            // Start on the first click. Render as soon as the module arrives,
            // without delaying the card behind a suspense fallback.
            setIdentity(undefined);
            void import("./imperial-identity").then(({ default: Card }) => setIdentity(() => Card), () => setIdentity(null));
        }
    };
    const close = () => {
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
    };
    return (
        <Popover
            placement="bottom"
            trigger="click"
            arrow={false}
            open={open}
            onOpenChange={toggle}
            destroyOnHidden
            styles={{ container: { background: "transparent", padding: "12px 14px 0", boxShadow: "none" } }}
            content={
                <div id={id} onKeyDown={(event) => {
                    if (event.key === "Escape") {
                        event.stopPropagation();
                        close();
                    }
                }} onBlur={(event) => {
                    const next = event.relatedTarget;
                    if (next && next !== trigger.current && !event.currentTarget.contains(next)) setOpen(false);
                }}>
                    {open && (Identity ? (
                        <Identity data={data} isError={isError} onClose={close} />
                    ) : Identity === null ? (
                        <div className="imperial-pill-loading" role="alert">
                            <span>名牌暂时无法展开</span>
                            <Link to="/cultivation" onClick={close} autoFocus>进入命宫</Link>
                        </div>
                    ) : <div role="status" className="imperial-pill-loading">帝印展开中…</div>)}
                </div>
            }
        >
            <button type="button" ref={trigger} data-imperial-destination="" className={className}
                aria-label="查看斗帝身份 · 诸天至尊" aria-expanded={open} aria-controls={open ? id : undefined}
                onKeyDown={(event) => { if (open && event.key === "Escape") close(); }}>
                {children}
            </button>
        </Popover>
    );
}
