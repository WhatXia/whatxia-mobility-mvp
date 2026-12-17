/**
 * Hook de resolución para `node --test` sobre TypeScript (Node 24, type stripping).
 *
 * - Resuelve el alias `@/` → `src/` (igual que tsconfig `paths`).
 * - Completa imports relativos sin extensión (`./x` → `./x.ts` | `./x/index.ts`).
 *
 * No instala dependencias ni transpila: solo ubica archivos.
 * Uso: node --import ./scripts/test/register-ts-paths.mjs --test "src/core/**\/*.test.ts"
 */
import { registerHooks } from "node:module";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
const srcRoot = path.join(projectRoot, "src");
const CANDIDATE_SUFFIXES = [".ts", ".tsx", path.join(path.sep, "index.ts")];

function isFile(candidate) {
  return existsSync(candidate) && statSync(candidate).isFile();
}

function resolveOnDisk(base) {
  if (isFile(base)) return base;
  for (const suffix of CANDIDATE_SUFFIXES) {
    const candidate = base + suffix;
    if (isFile(candidate)) return candidate;
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    let base = null;

    // Subrutas de Next sin "exports" ESM (next/server → next/server.js).
    if (specifier === "next/server") {
      return nextResolve("next/server.js", context);
    }

    if (specifier.startsWith("@/")) {
      base = path.join(srcRoot, specifier.slice(2));
    } else if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:") &&
      // Solo código propio: los require() CJS de node_modules se resuelven solos.
      !fileURLToPath(context.parentURL).includes(`${path.sep}node_modules${path.sep}`)
    ) {
      base = path.resolve(
        path.dirname(fileURLToPath(context.parentURL)),
        specifier,
      );
    }

    if (base) {
      const found = resolveOnDisk(base);
      if (found) {
        return nextResolve(pathToFileURL(found).href, context);
      }
    }

    return nextResolve(specifier, context);
  },
});
