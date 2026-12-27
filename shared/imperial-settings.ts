export const DOU_EMPEROR_REALM_ID = "realm-dou-emperor";

export const imperialIntensityLabels = { full: "盛典", daily: "日常", silent: "静默" } as const;
export type ImperialEffects = keyof typeof imperialIntensityLabels;
export type ImperialSettings = { enabled: boolean; welcome: boolean; intensity: ImperialEffects };

export const defaultImperialSettings: Readonly<ImperialSettings> = Object.freeze({
    enabled: true,
    welcome: true,
    intensity: "full",
});

export function sameImperialSettings(a: ImperialSettings, b: ImperialSettings) {
    return a.enabled === b.enabled && a.welcome === b.welcome && a.intensity === b.intensity;
}
