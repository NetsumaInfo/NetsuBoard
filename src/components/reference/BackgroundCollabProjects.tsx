import { useEffect, useRef } from "react";
import { useConvexAuth, useQuery } from "convex/react";

import { api } from "@/lib/convexApi";
import { nr } from "@/lib/bridge";
import { refreshNativeCollaborationAuth } from "@/lib/collab/authBridge";
import { createBackgroundProjects, type BackgroundTarget } from "@/lib/collab/backgroundProjects";
import type { ProjectRole } from "@/lib/collab/types";

const SCENE_SCAN_MS = 60_000;
// Also what hands the key to a device newly registered on the account: the engine re-reads the
// roster of every open project each time the native auth is configured.
const AUTH_REFRESH_MS = 2 * 60_000;

type ProjectSummary = { projectId: string; role: ProjectRole };

/** Serves every shared board of this machine from the moment the account is signed in. */
export function BackgroundCollabProjects() {
  const { isAuthenticated } = useConvexAuth();
  const projects = useQuery(api.projects.listProjectSummaries) as ProjectSummary[] | undefined;
  const keeper = useRef<ReturnType<typeof createBackgroundProjects> | null>(null);
  keeper.current ??= createBackgroundProjects();

  useEffect(() => {
    const current = keeper.current!;
    if (!isAuthenticated || !projects?.length) {
      void current.sync([]);
      return;
    }
    let cancelled = false;
    const scan = async () => {
      const scenes = (await nr.reference?.listScenes()) ?? [];
      if (cancelled) return;
      const roles = new Map(projects.map((project) => [project.projectId, project.role]));
      const targets: BackgroundTarget[] = [];
      for (const scene of scenes) {
        const projectId = scene.collaboration?.projectId;
        const role = projectId ? roles.get(projectId) : undefined;
        if (projectId && role) targets.push({ projectId, sceneId: scene.id, role });
      }
      await current.sync(targets);
    };
    const start = async () => {
      if (!(await refreshNativeCollaborationAuth().catch(() => false)) || cancelled) return;
      await scan();
    };
    void start();
    const scanTimer = window.setInterval(() => void scan().catch(() => undefined), SCENE_SCAN_MS);
    const authTimer = window.setInterval(
      () => void refreshNativeCollaborationAuth().catch(() => undefined),
      AUTH_REFRESH_MS,
    );
    return () => {
      cancelled = true;
      window.clearInterval(scanTimer);
      window.clearInterval(authTimer);
    };
  }, [isAuthenticated, projects]);

  useEffect(() => () => void keeper.current?.stop(), []);
  return null;
}
