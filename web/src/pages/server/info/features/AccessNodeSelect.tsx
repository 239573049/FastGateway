import { useEffect, useMemo, useState } from "react";

import { Select } from "@/components/arc/select/select";
import { ClusterRole, getClusterState, type ClusterState } from "@/services/ClusterService";

import styles from "../info.module.css";

/** Radix Select disallows empty string item values; sentinel represents direct connection. */
const DIRECT = "__direct__";

interface AccessNodeSelectProps {
    value?: string | null;
    onChange: (accessNodeId: string | null) => void;
}

/**
 * Only renders when running as Master with at least one connected/registered Worker.
 */
export default function AccessNodeSelect({ value, onChange }: AccessNodeSelectProps) {
    const [state, setState] = useState<ClusterState | null>(null);

    useEffect(() => {
        let cancelled = false;
        getClusterState()
            .then((res) => {
                if (!cancelled) setState(res);
            })
            .catch(() => {
                if (!cancelled) setState(null);
            });
        return () => {
            cancelled = true;
        };
    }, []);

    const options = useMemo(() => {
        if (!state || state.role !== ClusterRole.Master || state.nodes.length === 0) {
            return [];
        }
        return [
            { value: DIRECT, label: "本节点直连 (默认)" },
            { value: "master", label: "主网关" },
            ...state.nodes.map((node) => ({
                value: node.id,
                label: node.online ? node.name : `${node.name} (离线)`,
            })),
        ];
    }, [state]);

    if (options.length === 0) return null;

    return (
        <div className={styles.sectionBox}>
            <h4 className={styles.sectionBoxTitle}>访问节点</h4>
            <Select
                label="由哪个网关访问上游"
                description="上游仅在某个节点内网可达时指定该节点；请求到达其他节点会自动中继过去。默认由收到请求的节点直连。"
                placeholder="本节点直连 (默认)"
                value={value || DIRECT}
                options={options}
                onValueChange={(next) => onChange(next === DIRECT ? null : next)}
            />
        </div>
    );
}
