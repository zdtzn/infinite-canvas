import { create } from "zustand";
import type { ImperialSettings } from "../../../shared/imperial-settings";

export type LocalUser = {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string;
    admin?: boolean;
    realmId?: string;
    imperial?: ImperialSettings;
};

type UserStore = {
    user: LocalUser | null;
    sessionRevision: number;
    setSession: (user: LocalUser) => void;
    clearSession: () => void;
};

export const useUserStore = create<UserStore>()((set) => ({
    user: null,
    sessionRevision: 0,
    setSession: (user) => set((state) => ({ user, sessionRevision: state.sessionRevision + 1 })),
    clearSession: () => set((state) => ({ user: null, sessionRevision: state.sessionRevision + 1 })),
}));
