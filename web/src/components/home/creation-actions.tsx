import { ArrowRight, PenLine } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { SpecularButton } from "@/components/ui/specular-button";
import { preloadRoute } from "@/lib/route-loaders";
import { ContinueCreation } from "./continue-creation";

const prepareCanvas = () => void preloadRoute("/canvas");

export function CreationActions() {
    const navigate = useNavigate();
    return (
        <div className="home-creation-actions">
            <SpecularButton
                onClick={() => navigate("/canvas?mode=new")}
                onPointerEnter={prepareCanvas}
                onPointerDown={prepareCanvas}
                onFocus={prepareCanvas}
                radius={10}
                tint="#ca402c"
                tintOpacity={0.99}
                textColor="#fffaf1"
                lineColor="#ffe7b3"
                baseColor="#942d20"
                intensity={1.15}
                shineSize={9}
                shineFade={38}
                thickness={1}
                proximity={220}
                className="home-create"
            >
                <PenLine size={17} aria-hidden="true" />
                起笔 · 新建画布
                <ArrowRight size={17} aria-hidden="true" />
            </SpecularButton>
            <ContinueCreation className="home-resume" />
        </div>
    );
}
