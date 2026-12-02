/**
 * Download the public demo/test PDFs listed in data/manifest.json into data/public/.
 * Verifies content type and records sha256 in data/manifest.lock.json so a changed
 * upstream file is noticed. Usage: npm run dataset:fetch [-- --force]
 */
import "./_env";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

interface Doc {
  id: string;
  url: string;
  title: string;
}

const root = process.cwd();
const outDir = path.join(root, "data", "public");
const lockPath = path.join(root, "data", "manifest.lock.json");

async function main() {
  const force = process.argv.includes("--force");
  const manifest = JSON.parse(await fs.readFile(path.join(root, "data", "manifest.json"), "utf8")) as { documents: Doc[] };
  const lock: Record<string, { sha256: string; bytes: number; fetchedAt: string }> = JSON.parse(await fs.readFile(lockPath, "utf8").catch(() => "{}"));
  await fs.mkdir(outDir, { recursive: true });

  let ok = 0;
  for (const d of manifest.documents) {
    const file = path.join(outDir, `${d.id}.pdf`);
    const exists = await fs.stat(file).then(() => true, () => false);
    if (exists && !force) {
      console.log(`· ${d.id} (cached)`);
      ok++;
      continue;
    }
    try {
      const res = await fetch(d.url, { headers: { "user-agent": "PassReady-dataset-fetcher/1.0" }, redirect: "follow", signal: AbortSignal.timeout(45_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      if (Buffer.from(buf.slice(0, 5)).toString() !== "%PDF-") throw new Error(`not a PDF (content-type ${res.headers.get("content-type")})`);
      const sha = createHash("sha256").update(buf).digest("hex");
      if (lock[d.id] && lock[d.id].sha256 !== sha) console.warn(`! ${d.id}: upstream file changed (sha256 differs from lock)`);
      await fs.writeFile(file, buf);
      lock[d.id] = { sha256: sha, bytes: buf.length, fetchedAt: new Date().toISOString() };
      console.log(`✓ ${d.id} ${(buf.length / 1024).toFixed(0)} KB`);
      ok++;
    } catch (e) {
      console.error(`✗ ${d.id}: ${(e as Error).message}  (${d.url})`);
    }
  }
  await fs.writeFile(lockPath, JSON.stringify(lock, null, 2) + "\n");
  console.log(`\n${ok}/${manifest.documents.length} documents in data/public/`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
