import { plugin, useComponent } from "@earendil-works/pi-roam/v1/web";
import type { PanelProps } from "./panel.tsx";

const TasksV1 = plugin("konni.tasks").component("coordinator-v1");
export function useTasksEnabled() {
	return !!useComponent(TasksV1);
}
export function TaskTab(_props: PanelProps) {
	return <TasksV1 />;
}
