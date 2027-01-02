import { ArrowUpRight, ChevronLeft, ChevronRight, Shuffle } from "lucide-react";
import { useState, type CSSProperties, type Ref } from "react";
import { useNavigate } from "react-router-dom";

import { PUBLIC_MODE } from "@/constant/runtime-config";
import { issueTransfer } from "@/services/work-transfer";
import { flamePrompt, heavenlyFlames } from "./heavenly-flames";
import "./flame-ranking.css";

const count = heavenlyFlames.length;
const groupSize = 6;
const rank = (index: number) => String(index + 1).padStart(2, "0");

function FlameArt({ index }: { index: number }) {
    const cell = index % 12;
    return (
        <span className="flame-art" aria-hidden="true" style={{
            backgroundImage: `url("/cultivation-realms/heavenly-flames-${Math.floor(index / 12) + 1}.webp")`,
            backgroundPosition: `${(cell % 4) * 100 / 3}% ${Math.floor(cell / 4) * 50}%`,
        }} />
    );
}

export function FlameRanking({ owner, ref }: { owner: string; ref: Ref<HTMLElement> }) {
    const [selected, select] = useState(0);
    const navigate = useNavigate();
    const flame = heavenlyFlames[selected];
    const group = Math.floor(selected / groupSize);
    const step = (delta: number) => select(index => (index + count + delta) % count);

    return (
        <section ref={ref} tabIndex={-1} className="flame-ranking" aria-labelledby="flame-title">
            <header className="flame-heading">
                <h2 id="flame-title" className="font-display">异火榜</h2>
                <span className="flame-seal font-brush">斗破苍穹</span>
                <span className="flame-rule" aria-hidden="true" />
                <span className="flame-count">共 <b>{count}</b> 道</span>
            </header>

            <div className="flame-stage" style={{ "--fire": flame.color } as CSSProperties}>
                <div className="flame-showcase">
                    <button type="button" aria-label="上一道异火" onClick={() => step(-1)}><ChevronLeft aria-hidden="true" /></button>
                    <div className="flame-orbit" aria-hidden="true">
                        <div className="flame-halo" />
                        <FlameArt key={selected} index={selected} />
                    </div>
                    <button type="button" aria-label="下一道异火" onClick={() => step(1)}><ChevronRight aria-hidden="true" /></button>
                </div>
                <div aria-live="polite" aria-atomic="true" className="flame-story">
                    <span className="flame-rank">异火榜 · 第 {rank(selected)} 位</span>
                    <h3 className="font-brush">{flame.name}</h3>
                    <p>{flame.lore}</p>
                </div>
                <button type="button" className="flame-create" title="带入丹青台提示词，不会自动生成" onClick={() => navigate("/image", {
                    state: issueTransfer(PUBLIC_MODE ? owner : "local", { kind: "excerpt", prompt: flamePrompt(flame) }),
                })}>
                    以此火起稿 <ArrowUpRight size={16} aria-hidden="true" />
                </button>
            </div>

            <div className="flame-catalog">
                <div className="flame-groups" role="group" aria-label="按名次查看异火">
                    {Array.from({ length: Math.ceil(count / groupSize) }, (_, i) => (
                        <button type="button" key={i} aria-pressed={group === i} onClick={() => { if (group !== i) select(i * groupSize); }}>
                            {rank(i * groupSize)}–{rank(Math.min((i + 1) * groupSize, count) - 1)}
                        </button>
                    ))}
                </div>
                <ol className="flame-list" aria-label="异火排名">
                    {heavenlyFlames.map((item, index) => (
                        <li key={item.name} className={Math.floor(index / groupSize) === group ? "in-group" : undefined}>
                            <button type="button" aria-pressed={index === selected} onClick={() => select(index)}
                                aria-label={`第${index + 1}位，${item.name}`}>
                                <span className="flame-number">{rank(index)}</span>
                                <FlameArt index={index} />
                                <span>{item.name}</span>
                            </button>
                        </li>
                    ))}
                    <li role="none" className={group === Math.floor((count - 1) / groupSize) ? "in-group" : undefined}>
                        <button type="button" className="flame-random" onClick={() => step(1 + Math.floor(Math.random() * (count - 1)))}>
                            <Shuffle size={16} aria-hidden="true" /> 随机一火
                        </button>
                    </li>
                </ol>
            </div>
        </section>
    );
}
