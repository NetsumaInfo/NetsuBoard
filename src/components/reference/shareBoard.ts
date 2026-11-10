// Turns the board on screen into a shared project (docs/collab.md §5), without inviting anyone.
// Shared by the invitation flow and the phone pairing of the collaboration dialog.

import { abortProject } from "@/lib/collab/client";
import { createCollaborativeProject } from "@/lib/collab/session";
import { prepareShareMedia } from "./boardMediaActions";
import { sceneItems } from "./boardFolders";
import { useBoard } from "./useReferenceBoard";
import type { useScenePersistence } from "./useScenePersistence";

export async function shareBoard(
  persistence: ReturnType<typeof useScenePersistence>,
): Promise<{ projectId: string }> {
  const before = {
    sceneId: useBoard.getState().sceneId,
    filePath: useBoard.getState().filePath,
  };
  // Un board converti traîne souvent des chemins absolus morts (dossier compagnon déplacé ou
  // vidé). Avant que la publication ne juge : chemins soignés quand les octets vivent
  // ailleurs, retéléchargement depuis le lien d'origine sinon, marquage du reste. Fait AVANT
  // l'adoption : la scène stockée — celle contre laquelle le natif autorise les imports — ne
  // doit connaître que des chemins vivants.
  await prepareShareMedia().catch(() => undefined);
  // Every folder level goes into the shared document, not just the one on screen.
  const st = useBoard.getState();
  const source = sceneItems(st.items, st.stash, st.folderPath.length ? st.folderPath[st.folderPath.length - 1].id : null);
  const adoption = await persistence.adoptIntoLibrary();
  let created: { projectId: string } | null = null;
  try {
    created = await createCollaborativeProject(source, adoption.sceneId!);
    if (adoption.adopted) persistence.completeAdoption(adoption.sceneId!);
    await persistence.bindCollaboration(created.projectId);
  } catch (failure) {
    // Undo the library copy and put the board back on its file, otherwise every failed attempt
    // leaves another identical board on the home screen — and one of them owns no document.
    // A project created a moment ago and bound to nothing is dropped with it.
    if (created) await abortProject(created.projectId).catch(() => undefined);
    if (adoption.adopted) await persistence.abortAdoption(before);
    throw failure;
  }
  return created;
}
