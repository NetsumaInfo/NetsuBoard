import { convexCloudUrl, convexSiteUrl } from "@/lib/convexEnv";

// The phone parses this exact shape (`docs/collab.md`, "Pairing a phone"): change it there too.
const PAIRING_SCHEME = "netsuboard://pair";
const PAIRING_VERSION = 1;

/** Both deployment URLs must be https: the phone refuses anything else. */
export const phonePairingAvailable = (): boolean =>
  convexCloudUrl.startsWith("https://") && convexSiteUrl.startsWith("https://");

export function pairingPayload(projectId: string, boardName: string): string {
  const query = [
    `v=${PAIRING_VERSION}`,
    `c=${encodeURIComponent(convexCloudUrl)}`,
    `s=${encodeURIComponent(convexSiteUrl)}`,
    `p=${encodeURIComponent(projectId)}`,
    `n=${encodeURIComponent(boardName)}`,
  ].join("&");
  return `${PAIRING_SCHEME}?${query}`;
}
