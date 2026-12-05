// Le test lit le CSS à l'exécution ; @types/node n'est pas installé.
declare module "node:fs" {
  export function readFileSync(path: string | URL, encoding: "utf8"): string;
}
