import "server-only";

import { databaseRequest, type DatabaseRequestContext } from "@/lib/db-request";

type Assets = NonNullable<DatabaseRequestContext["assets"]>;

// Share only the initialization work. Keep the decoded data in the caller's
// cache, and release the in-flight promise on failure so a later request retries.
export function dataLoader(
  isLoaded: () => boolean,
  loadLocal: () => unknown,
  loadAssets: (assets: Assets) => Promise<void>
) {
  let pending: Promise<void> | undefined;
  return async function ensureLoaded(): Promise<void> {
    if (isLoaded()) return;
    const assets = databaseRequest.getStore()?.assets;
    if (!assets) {
      loadLocal();
      return;
    }
    return pending ??= loadAssets(assets).finally(() => { pending = undefined; });
  };
}

async function fetchAsset(assets: Assets, path: string) {
  const response = await assets.fetch(new Request(`https://assets.local/_shepherd-data/${path}`));
  if (!response.ok) throw new Error(`Failed to load ${path} (${response.status})`);
  return response;
}

export async function readAssetJson<T>(assets: Assets, path: string): Promise<T> {
  return (await fetchAsset(assets, path)).json();
}

export async function readAssetBuffer(assets: Assets, path: string) {
  const response = await fetchAsset(assets, path);
  return Buffer.from(await response.arrayBuffer());
}

export function localFileSystem() {
  if (databaseRequest.getStore()?.assets) {
    throw new Error("Load the discovery assets before reading them in a Worker.");
  }
  return process.getBuiltinModule("node:fs");
}
