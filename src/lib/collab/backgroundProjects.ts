import { closeProject, openProject } from "./client";
import type { ProjectRole } from "./types";

export type BackgroundTarget = { projectId: string; sceneId: string; role: ProjectRole };

/**
 * Keeps one engine lease per shared board of this machine, whether or not the board is on screen.
 * The engine only serves (key, edits, media) projects that hold a lease, so without this a phone
 * of the same account gets nothing until the board is opened. Leases are counted by the engine:
 * the board opening or closing the same project takes its own lease and never drops this one.
 */
export function createBackgroundProjects() {
  const leases = new Map<string, { sceneId: string; leaseId: string }>();
  let queue: Promise<void> = Promise.resolve();

  async function release(projectId: string) {
    const held = leases.get(projectId);
    if (!held) return;
    leases.delete(projectId);
    await closeProject(projectId, held.leaseId).catch(() => undefined);
  }

  async function reconcile(targets: BackgroundTarget[]) {
    const wanted = new Map(targets.map((target) => [target.projectId, target]));
    for (const [projectId, held] of [...leases]) {
      if (wanted.get(projectId)?.sceneId !== held.sceneId) await release(projectId);
    }
    for (const target of targets) {
      if (leases.has(target.projectId)) continue;
      try {
        const session = await openProject(target.projectId, target.sceneId, target.role);
        leases.set(target.projectId, { sceneId: target.sceneId, leaseId: session.leaseId });
      } catch (error) {
        // Retried on the next pass: a project still waiting for its key opens once it arrives.
        console.warn("[collab] background open failed", target.projectId, error);
      }
    }
  }

  // Passes never overlap: two concurrent ones would each open the same project.
  const enqueue = (work: () => Promise<void>) => (queue = queue.then(work, work));

  return {
    sync: (targets: BackgroundTarget[]) => enqueue(() => reconcile(targets)),
    stop: () => enqueue(() => reconcile([])),
  };
}
