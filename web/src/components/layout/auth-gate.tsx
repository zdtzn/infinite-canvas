import { LoaderCircle } from "lucide-react";
import { type ReactNode, Suspense, useEffect, useState } from "react";
import { preload } from "react-dom";

import { LOGIN_TRANSITION_MS, LoginRealmBackground, LoginTransition, selectLoginTransitionMessage } from "@/components/auth/login-realm";
import { AccountSessionController, preloadAccountSessionRuntime } from "@/components/layout/account-session-controller";
import { DOU_EMPEROR_REALM_ID } from "../../../../shared/imperial-settings";
import { fetchAuthStatus, loginAccess, setupAccess, registerAccess, type AuthUser } from "@/services/server-api";
import { useUserStore, type LocalUser } from "@/stores/use-user-store";
import { PUBLIC_MODE } from "@/constant/runtime-config";

import { lazyRoute } from "@/lib/lazy-route";
import { userFacingErrorMessage } from "@/lib/friendly-error";
import { preloadRoute } from "@/lib/route-loaders";

const loadLoginForm = () => import("./login-form");
const LoginFormView = lazyRoute(loadLoginForm);

type AccessForm = { displayName: string; accessCode: string; personalCode: string; email?: string; code?: string; register?: boolean };

function preloadHomeBackground(authUser: AuthUser) {
    if (window.location.pathname === "/") {
        if (authUser.realmId === DOU_EMPEROR_REALM_ID && authUser.imperial?.enabled !== false) {
            preload("/imperial/realm-scene-v2.webp", { as: "image", type: "image/webp", fetchPriority: "high", media: "(min-width: 641px)" });
            preload("/imperial/realm-scene-mobile-v2.webp", { as: "image", type: "image/webp", fetchPriority: "high", media: "(max-width: 640px)" });
        } else {
            preload("/images/hero-main.webp", { as: "image", type: "image/webp", fetchPriority: "high" });
        }
    }
}

function localUser({ userId, displayName, avatarUrl, admin, realmId, imperial }: AuthUser): LocalUser {
    return { id: userId, username: displayName, displayName, avatarUrl: avatarUrl || "", admin, realmId, imperial };
}

function activateUser(authUser: AuthUser, setSession: (user: LocalUser) => void) {
    preloadHomeBackground(authUser);
    setSession(localUser(authUser));
}

export function AuthGate({ children }: { children: ReactNode }) {
    const user = useUserStore((state) => state.user);
    const setSession = useUserStore((state) => state.setSession);
    const clearSession = useUserStore((state) => state.clearSession);
    const [configured, setConfigured] = useState(true);
    const [registrationEnabled, setRegistrationEnabled] = useState(false);
    const [passwordResetEnabled, setPasswordResetEnabled] = useState(false);
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState("");
    const [transitionMessage, setTransitionMessage] = useState("");

    useEffect(() => {
        // Load code alongside authentication. Intent preloads may fetch account
        // data (notably chat); warmup mode only imports the route module.
        void preloadRoute(window.location.pathname, { fromWarmup: true });
        if (!PUBLIC_MODE) {
            setLoading(false);
            return;
        }
        let active = true;
        void fetchAuthStatus()
            .then((status) => {
                if (!active) return;
                setConfigured(status.configured);
                setRegistrationEnabled(Boolean(status.emailRegistrationEnabled));
                setPasswordResetEnabled(Boolean(status.passwordResetEnabled));
                if (status.user) {
                    void preloadAccountSessionRuntime();
                    activateUser(status.user, setSession);
                } else {
                    void loadLoginForm().catch(() => undefined);
                    clearSession();
                }
            })
            .catch((reason) => active && setError(userFacingErrorMessage(reason, "暂时无法连接，请检查网络后再试")))
            .finally(() => active && setLoading(false));
        return () => {
            active = false;
        };
    }, [clearSession, setSession]);

    useEffect(() => {
        if (!PUBLIC_MODE) return;
        const handleInvalidSession = () => {
            clearSession();
            setError("登录状态已失效，请重新进入");
        };
        window.addEventListener("canvas:auth-invalid", handleInvalidSession);
        return () => window.removeEventListener("canvas:auth-invalid", handleInvalidSession);
    }, [clearSession]);

    const submit = async (values: AccessForm) => {
        setSubmitting(true);
        setError("");
        try {
            const result = configured ? (values.register ? await registerAccess(values) : await loginAccess(values)) : await setupAccess(values);
            setConfigured(true);
            void preloadAccountSessionRuntime();
            preloadHomeBackground(result.user);
            setTransitionMessage(selectLoginTransitionMessage(result.user.userId));
            const transitionDuration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 160 : LOGIN_TRANSITION_MS;
            await new Promise((resolve) => window.setTimeout(resolve, transitionDuration));
            setTransitionMessage("");
            setSession(localUser(result.user));
        } catch (reason) {
            setError(userFacingErrorMessage(reason, "暂时无法登录，请稍后再试"));
        } finally {
            setSubmitting(false);
        }
    };

    // Keep both gates mounted across sign-in and sign-out. Preparing a workspace
    // must not restart the authentication request or skip logout cleanup.
    const renderContent = () => {
        if (!PUBLIC_MODE) return <>{children}</>;
        if (transitionMessage) return <LoginTransition message={transitionMessage} />;
        if (loading) return <AuthLoadingScreen />;
        if (user) return <>{children}</>;

        return (
            <Suspense fallback={<AuthLoadingScreen />}>
                <LoginFormView configured={configured} registrationEnabled={registrationEnabled} passwordResetEnabled={passwordResetEnabled} error={error} submitting={submitting} submit={submit} />
            </Suspense>
        );
    };
    return <AccountSessionController>{renderContent()}</AccountSessionController>;
}

function AuthLoadingScreen() {
    return (
        <LoginRealmBackground>
            <div className="grid min-h-dvh place-items-center px-6 text-center">
                <div className="flex flex-col items-center">
                    <span className="mb-6 size-11 bg-[#c9a86a]" style={{ mask: "url(/logo.svg) center / contain no-repeat", WebkitMask: "url(/logo.svg) center / contain no-repeat" }} aria-hidden="true" />
                    <LoaderCircle className="mb-4 size-5 animate-spin text-[#c9a86a]" aria-hidden="true" />
                    <p className="text-sm text-[#c9c4b9]">正在感知此方天地……</p>
                </div>
            </div>
        </LoginRealmBackground>
    );
}
