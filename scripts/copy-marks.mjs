import { cpSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const source = "node_modules/@oneloneraven/core-suite-ui/marks";
const target = "public/marks";

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
for (const file of readdirSync(source).filter(name => name.startsWith("g"))) {
  cpSync(join(source, file), join(target, file));
}
