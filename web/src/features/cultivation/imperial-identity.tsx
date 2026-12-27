import { ArrowRight, Brush, X } from "lucide-react";
import { Link } from "react-router-dom";

import { useUserStore } from "@/stores/use-user-store";
import { ImperialEmblem } from "./imperial-emblem";
import { useImperialMode } from "./imperial-mode";
import type { CultivationProfile } from "@/services/server-api";
import { imageQuotaText } from "./utils";
import "./imperial-identity.css";

function Stat({ label, value, unit }: { label: string; value?: number; unit?: string }) {
    const full = value?.toLocaleString("zh-CN");
    const compact = value != null && value >= 100_000;
    return <div>
        <dt>{label}</dt>
        <dd title={full && full + (unit || "")}>
            {compact ? value.toLocaleString("zh-CN", { notation: "compact", maximumFractionDigits: 1 }) : full ?? "—"}
            {unit && value != null && <small>{unit}</small>}
        </dd>
    </div>;
}

export default function ImperialIdentity({ onClose, data, isError }: { onClose: () => void; data?: CultivationProfile; isError: boolean }) {
    const name = useUserStore((state) => state.user?.displayName);
    const { effects, imperialHeroQuote } = useImperialMode();
    return (
        <section className="emperor-identity" aria-label="斗帝身份">
            <button type="button" className="emperor-identity-close" aria-label="收起斗帝身份" onClick={onClose} autoFocus><X size={18} /></button>
            <header>
                <div className="emperor-identity-name" title={data?.displayName || name}>{data?.displayName || name}</div>
                <ImperialEmblem effects={effects} />
                <h2 className="font-display"><span className="sr-only">斗帝 · </span>诸天至尊</h2>
                <p>{imperialHeroQuote}</p>
            </header>
            <dl>
                <Stat label="累计创作" value={data?.totalImages} unit="幅" />
                <Stat label="修行天数" value={data?.activeDays} unit="天" />
                <Stat label="累计修为" value={data?.totalXp} />
            </dl>
            <div className="emperor-identity-quota">
                <Brush size={15} aria-hidden="true" />
                <span>丹青台</span>
                <strong>{data ? imageQuotaText(data) : isError ? "额度暂不可用" : "正在读取额度"}</strong>
            </div>
            <footer>
                <Link to="/image" onClick={onClose}>执笔作画</Link>
                <Link to="/cultivation" onClick={onClose}>进入命宫 <ArrowRight size={16} aria-hidden="true" /></Link>
            </footer>
        </section>
    );
}
