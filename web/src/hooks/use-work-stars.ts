import { useCallback, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PUBLIC_MODE } from "@/constant/runtime-config";
import { persistStarChange, readStars } from "@/services/work-stars";
import { useUserStore } from "@/stores/use-user-store";

export function useWorkStars(owner: string, enabled: boolean) {
    const client = useQueryClient();
    const channel = useRef<BroadcastChannel | undefined>(undefined);
    const current = useRef("");
    const { data, isError, refetch } = useQuery({
        queryKey: ["work-stars", owner],
        queryFn: () => readStars(owner),
        enabled: !!owner && enabled,
        gcTime: 0,
        retry: false,
        refetchOnWindowFocus: true,
    });
    useEffect(() => {
        if (!owner || !enabled) return;
        current.current = owner;
        try {
            const changes = new BroadcastChannel(`danqing-stars:${owner}`);
            changes.onmessage = () => { void refetch(); };
            channel.current = changes;
        } catch { /* Refresh on focus when cross-tab messaging is unavailable. */ }
        return () => {
            channel.current?.close();
            channel.current = undefined;
            current.current = "";
        };
    }, [enabled, owner, refetch]);

    const change = useCallback(async (value: Parameters<typeof persistStarChange>[1]) => {
        const authorized = () => !PUBLIC_MODE || useUserStore.getState().user?.id === owner;
        const valid = () => authorized() && (current.current === owner || "deleted" in value);
        const next = await persistStarChange(owner, value, valid);
        if (!next || !valid()) return false;
        if (current.current === owner) {
            await client.cancelQueries({ queryKey: ["work-stars", owner] });
            if (current.current !== owner || !authorized()) return false;
            client.setQueryData(["work-stars", owner], next);
            channel.current?.postMessage("refresh");
        }
        return true;
    }, [client, owner]);

    return { items: enabled ? data || [] : [], ready: !!data, isError, change, refetch };
}
