import { existsSync } from "node:fs";

if (existsSync("BUILD_BLOCKED")) {
  console.error("Build bloqué : le fichier BUILD_BLOCKED est présent à la racine.");
  process.exit(1);
}
