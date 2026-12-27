import { ArrowUpRight, Brush, ChevronRight, Images, Palette } from "lucide-react";
import { Link } from "react-router-dom";

import { cultivationStageLabel, imageQuotaText } from "@/features/cultivation/utils";
import { preloadRoute } from "@/lib/route-loaders";
import type { CultivationProfile } from "@/services/server-api";

const tools = [
    { path: "/image", label: "丹青台", detail: "文生图与图生图", icon: Brush },
    { path: "/color-alchemy", label: "灵彩", detail: "调色与修图", icon: Palette },
    { path: "/assets", label: "藏卷阁", detail: "查看我的素材", icon: Images },
] as const;

function prepare(path: string) {
    const warm = () => void preloadRoute(path);
    return { onPointerEnter: warm, onFocus: warm, onPointerDown: warm };
}

export function StudioRail({ profile, imperial, showProfile }: { profile?: CultivationProfile; imperial: boolean; showProfile: boolean }) {
    const name = profile ? (imperial ? profile.displayName : cultivationStageLabel(profile.realmName, profile.stageName)) : "我的命宫";
    const quota = profile ? imageQuotaText(profile) : "查看修炼信息";
    return (
        <nav className="home-studio" aria-label="创作常用入口">
            {showProfile && (
                <Link to="/cultivation" {...prepare("/cultivation")} className="home-studio-profile" aria-label={`进入命宫，${name}，${quota}`} title={`${name} · ${quota}`}>
                    <span className="home-studio-stamp font-display" aria-hidden="true">命宫</span>
                    <span>
                        <strong className="font-display">{name}</strong>
                        <small>{quota}</small>
                    </span>
                    <span className="home-studio-link">{imperial ? "看详情" : "去修行"} <ChevronRight size={16} aria-hidden="true" /></span>
                </Link>
            )}
            <div>
                {tools.map(({ path, label, detail, icon: Icon }) => (
                    <Link to={path} key={path} {...prepare(path)}>
                        <Icon size={26} strokeWidth={1.45} aria-hidden="true" />
                        <span><strong className="font-display">{label}</strong><small>{detail}</small></span>
                        <ArrowUpRight size={15} aria-hidden="true" />
                    </Link>
                ))}
            </div>
        </nav>
    );
}
