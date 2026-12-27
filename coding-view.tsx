// Prototype: the same coordinator inside Coding. Keep the workspace as the target for panel navigation.
import type { WorkspaceId } from "@earendil-works/pi-roam/v1";
import { CodingApp } from "@earendil-works/pi-roam/v1/coding";
import { useLinks, type WorkspaceViewProps } from "@earendil-works/pi-roam/v1/web";
import { useEffect } from "react";
import { Embedded } from "./embedded.ts";
import type { AppRoute } from "./route.ts";
import { WorkspaceScreen } from "./workspace-screen.tsx";

// Coding's rail honors even a previously stored Opens with. Correct only the bare coordinator
// landing, not a session (including a guest's link), Settings or the explicit standalone action.
export function EnterCoding({ workspace }: { workspace: WorkspaceId }) {
	const links = useLinks();
	useEffect(
		() => links.replace({ kind: "workspace", workspace }, { kind: "app", app: CodingApp }),
		[workspace, links],
	);
	return null;
}

export function CodingView({ workspace, held, route }: WorkspaceViewProps<readonly ["info"], AppRoute>) {
	return (
		<Embedded.Provider value={workspace}>
			<WorkspaceScreen
				key={workspace}
				workspace={workspace}
				name={held.data.info.name}
				route={route}
				target={null}
				focus={{ kind: "here" }}
			/>
		</Embedded.Provider>
	);
}
