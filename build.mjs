import { cp, mkdir, readdir, writeFile } from "node:fs/promises";

const api = URL.parse(process.env.API_URL);
if (!api || api.protocol !== "https:" || api.href !== api.origin + "/") {
  throw new Error(
    "API_URL debe ser el origen HTTPS de Railway sin rutas ni credenciales.",
  );
}

const source = new URL("./frontend/", import.meta.url);
const output = new URL("./dist/", import.meta.url);
await mkdir(output, { recursive: true });
for (const name of await readdir(source)) {
  if (
    name === "config.js" ||
    !/^(vendor|index\.html|streets\.bin|[\w-]+\.(js|css))$/.test(name)
  )
    continue;
  await cp(new URL(name, source), new URL(name, output), { recursive: true });
}
await writeFile(
  new URL("config.js", output),
  `window.API_URL = ${JSON.stringify(api.origin)};\nwindow.PRIVACY_CONTACT = ${JSON.stringify(process.env.PRIVACY_CONTACT || "")};\n`,
);
